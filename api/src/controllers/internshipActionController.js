import mongoose from 'mongoose';
import Internship from '../models/Internship.js';
import InternshipAction from '../models/InternshipAction.js';
import User from '../models/User.js';
import {
  STUDENT_ELIGIBILITY_USER_SELECT,
  buildRestrictedFeatureMessage,
  evaluateStudentEligibility,
} from '../utils/studentVerificationPolicy.js';

const STUDENT_ELIGIBILITY_SELECT = STUDENT_ELIGIBILITY_USER_SELECT;

export const updateInternshipAction = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { action } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid internship ID',
      });
    }

    const normalizedAction = action === 'skipped' ? 'rejected' : action;

    if (!['accepted', 'rejected', 'saved', 'unsaved'].includes(normalizedAction)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid action',
      });
    }

    const [internship, student, decisionCount] = await Promise.all([
      Internship.findOne({
        _id: id,
        status: 'active',
      }),
      User.findById(req.user.id).select(STUDENT_ELIGIBILITY_SELECT),
      InternshipAction.countDocuments({
        user: req.user.id,
        decision: { $in: ['accepted', 'rejected'] },
      }),
    ]);

    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student account not found',
      });
    }

    if (!internship) {
      return res.status(404).json({
        success: false,
        message: 'Active internship not found',
      });
    }

    const eligibility = evaluateStudentEligibility(student, {
      pendingActionCount: decisionCount,
    });

    if (eligibility.graduationExpired) {
      return res.status(403).json({
        success: false,
        code: 'GRADUATION_EXPIRED',
        message: eligibility.blockMessage,
        data: { eligibility },
      });
    }

    const isDecisionAction = normalizedAction === 'accepted' || normalizedAction === 'rejected';
    const isSaveAction = normalizedAction === 'saved';

    if (isSaveAction && !eligibility.canSaveInternships) {
      return res.status(403).json({
        success: false,
        code: 'VERIFICATION_REQUIRED',
        message: eligibility.blockMessage,
        data: { eligibility },
      });
    }

    const nextEligibility = eligibility;

    const update = isDecisionAction
      ? { decision: normalizedAction }
      : { saved: normalizedAction === 'saved' };

    const result = await InternshipAction.findOneAndUpdate(
      { user: req.user.id, internship: id },
      {
        $set: update,
        $setOnInsert: { user: req.user.id, internship: id },
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    return res.json({
      success: true,
      message: 'Internship action updated',
      data: result,
      eligibility: nextEligibility,
    });
  } catch (error) {
    return next(error);
  }
};

export const getMyInternshipActions = async (req, res, next) => {
  try {
    const [actions, student] = await Promise.all([
      InternshipAction.find({
        user: req.user.id,
      })
        .populate('internship')
        .sort({ updatedAt: -1 }),
      User.findById(req.user.id).select(STUDENT_ELIGIBILITY_SELECT),
    ]);

    const decisionCount = actions.filter(
      (entry) => entry?.decision === 'accepted' || entry?.decision === 'rejected'
    ).length;

    const eligibility = student
      ? evaluateStudentEligibility(student, { pendingActionCount: decisionCount })
      : null;

    const wantsSavedOnly =
      req.query?.saved === 'true' ||
      req.query?.tab === 'saved' ||
      req.query?.view === 'saved';

    if (wantsSavedOnly && eligibility && !eligibility.canViewSavedInternships) {
      return res.status(403).json({
        success: false,
        code: eligibility.blockCode || 'VERIFICATION_REQUIRED',
        message: buildRestrictedFeatureMessage(eligibility, 'view saved internships'),
        eligibility,
      });
    }

    const sanitizedActions =
      eligibility && !eligibility.canViewSavedInternships
        ? actions
            .filter((entry) => entry?.decision === 'accepted' || entry?.decision === 'rejected')
            .map((entry) => {
              const plain = typeof entry.toObject === 'function' ? entry.toObject() : { ...entry };
              return { ...plain, saved: false };
            })
        : actions;

    return res.json({
      success: true,
      data: sanitizedActions,
      eligibility,
    });
  } catch (error) {
    return next(error);
  }
};

const MAX_GUEST_SYNC_ITEMS = 100;

/**
 * Bulk-sync guest accept/skip decisions into the authenticated student's InternshipAction history.
 * Strictly derives account ownership from req.user.id, is idempotent, and never creates Applications.
 */
export const syncGuestInternshipDecisions = async (req, res, next) => {
  try {
    const rawDecisions = req.body?.decisions;
    if (!Array.isArray(rawDecisions)) {
      return res.status(400).json({
        success: false,
        message: 'decisions must be an array.',
      });
    }
    if (rawDecisions.length > MAX_GUEST_SYNC_ITEMS) {
      return res.status(400).json({
        success: false,
        message: `At most ${MAX_GUEST_SYNC_ITEMS} guest decisions can be synced at once.`,
      });
    }

    const [student, currentDecisionCount] = await Promise.all([
      User.findById(req.user.id).select(STUDENT_ELIGIBILITY_SELECT),
      InternshipAction.countDocuments({
        user: req.user.id,
        decision: { $in: ['accepted', 'rejected'] },
      }),
    ]);

    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student account not found',
      });
    }

    const initialEligibility = evaluateStudentEligibility(student, {
      pendingActionCount: currentDecisionCount,
    });

    if (initialEligibility.graduationExpired) {
      return res.status(403).json({
        success: false,
        code: 'GRADUATION_EXPIRED',
        message: initialEligibility.blockMessage,
        data: { eligibility: initialEligibility },
      });
    }

    // Deduplicate by internshipId, keeping the most recent valid decision
    const deduped = new Map();
    let ignored = 0;

    for (const entry of rawDecisions) {
      if (!entry || typeof entry !== 'object') {
        ignored += 1;
        continue;
      }
      const internshipId = String(entry.internshipId || '').trim();
      const rawAction = String(entry.decision || '').trim().toLowerCase();
      const decision = rawAction === 'skipped' ? 'rejected' : rawAction;
      if (
        !mongoose.isValidObjectId(internshipId) ||
        (decision !== 'accepted' && decision !== 'rejected')
      ) {
        ignored += 1;
        continue;
      }
      const ts = Number(entry.timestamp);
      const timestamp = Number.isFinite(ts) && ts > 0 ? ts : 0;
      const existing = deduped.get(internshipId);
      if (!existing || timestamp >= existing.timestamp) {
        deduped.set(internshipId, { internshipId, decision, timestamp });
      }
    }

    if (deduped.size === 0) {
      return res.json({
        success: true,
        message: 'No valid guest decisions to sync.',
        data: { synced: 0, alreadyRecorded: 0, ignored, totalProcessed: 0 },
        eligibility: initialEligibility,
      });
    }

    const candidateIds = [...deduped.keys()];
    const [activeInternships, existingActions] = await Promise.all([
      Internship.find({ _id: { $in: candidateIds }, status: 'active' }).select('_id').lean(),
      InternshipAction.find({
        user: req.user.id,
        internship: { $in: candidateIds },
      })
        .select('internship decision')
        .lean(),
    ]);

    const activeIdSet = new Set(activeInternships.map((doc) => String(doc._id)));
    const existingDecisionSet = new Set(
      existingActions
        .filter((doc) => doc.decision === 'accepted' || doc.decision === 'rejected')
        .map((doc) => String(doc.internship))
    );

    let synced = 0;
    let alreadyRecorded = 0;

    for (const { internshipId, decision } of deduped.values()) {
      if (!activeIdSet.has(internshipId)) {
        ignored += 1;
        continue;
      }
      if (existingDecisionSet.has(internshipId)) {
        alreadyRecorded += 1;
        continue;
      }
      try {
        await InternshipAction.findOneAndUpdate(
          {
            user: req.user.id,
            internship: internshipId,
            decision: { $nin: ['accepted', 'rejected'] },
          },
          {
            $set: { decision },
            $setOnInsert: { user: req.user.id, internship: internshipId },
          },
          {
            new: true,
            upsert: true,
            runValidators: true,
            setDefaultsOnInsert: true,
          }
        );
        synced += 1;
      } catch (writeError) {
        // Concurrent sync already recorded a decision for this (user, internship) pair
        if (writeError?.code === 11000) {
          alreadyRecorded += 1;
          continue;
        }
        throw writeError;
      }
    }

    const eligibility = evaluateStudentEligibility(student, {
      pendingActionCount: currentDecisionCount + synced,
    });

    return res.json({
      success: true,
      message: synced > 0 ? `Synced ${synced} guest decision(s).` : 'Guest decisions already synced.',
      data: { synced, alreadyRecorded, ignored, totalProcessed: deduped.size },
      eligibility,
    });
  } catch (error) {
    return next(error);
  }
};

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  GUEST_DECISIONS_SCHEMA_VERSION,
  GUEST_DECISIONS_STORAGE_KEY,
  LAST_ACCOUNT_STORAGE_KEY,
  buildLoginUrlWithReturn,
  clearGuestDecisions,
  consumeReturnInternshipId,
  filterOutGuestDecisions,
  getLastAccountId,
  loadGuestDecisions,
  needsGuestImportConfirmation,
  prioritizeReturnCard,
  recordLastAccountId,
  sanitizeReturnPath,
  saveGuestDecision,
  saveReturnInternshipId,
  syncGuestDecisionsToAccount,
} from "../web/src/features/internships/guestDecisions.mjs";
import {
  deriveStudentEligibilityFromUser,
  getGuestLoginBannerContent,
  resolveGuestActionAttempt,
  resolveStudentActionGate,
} from "../web/src/features/internships/feedUtils.mjs";
import { evaluateStudentApplicationRequirements } from "../web/src/features/profile/profileUtils.mjs";
import {
  buildVerificationUrlWithReturn,
  clearVerificationReturnPath,
  getVerificationReturnPath,
  saveVerificationReturnPath,
} from "../web/src/features/verification/verificationUtils.mjs";
import {
  getMyInternshipActions,
  syncGuestInternshipDecisions,
  updateInternshipAction,
} from "../api/src/controllers/internshipActionController.js";
import { internshipDetails } from "../api/src/controllers/internshipController.js";
import { applicationController } from "../api/src/controllers/applicationController.js";
import Application from "../api/src/models/Application.js";
import Internship from "../api/src/models/Internship.js";
import InternshipAction from "../api/src/models/InternshipAction.js";
import User from "../api/src/models/User.js";

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    _dump: () => Object.fromEntries(map.entries()),
  };
}

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test("guest accept and skip decisions persist in versioned storage with minimal fields", () => {
  const storage = createMemoryStorage();

  saveGuestDecision("67bb8e7d206f4a38b9c1d001", "accepted", {
    storage,
    timestamp: 1700000001000,
  });
  saveGuestDecision("67bb8e7d206f4a38b9c1d002", "skipped", {
    storage,
    timestamp: 1700000002000,
  });

  const raw = JSON.parse(storage.getItem(GUEST_DECISIONS_STORAGE_KEY));
  assert.equal(raw.version, GUEST_DECISIONS_SCHEMA_VERSION);
  assert.equal(raw.decisions.length, 2);

  for (const entry of raw.decisions) {
    assert.deepEqual(Object.keys(entry).sort(), ["decision", "internshipId", "timestamp"]);
  }
  assert.deepEqual(raw.decisions[0], {
    internshipId: "67bb8e7d206f4a38b9c1d001",
    decision: "accepted",
    timestamp: 1700000001000,
  });
  assert.deepEqual(raw.decisions[1], {
    internshipId: "67bb8e7d206f4a38b9c1d002",
    decision: "rejected",
    timestamp: 1700000002000,
  });

  // Reload filtering removes decided internships
  const feed = [
    { id: "67bb8e7d206f4a38b9c1d001", roleTitle: "Role A" },
    { id: "67bb8e7d206f4a38b9c1d002", roleTitle: "Role B" },
    { id: "67bb8e7d206f4a38b9c1d003", roleTitle: "Role C" },
  ];
  const visible = filterOutGuestDecisions(feed, storage);
  assert.deepEqual(visible.map((item) => item.id), ["67bb8e7d206f4a38b9c1d003"]);

  // Updating an existing decision replaces it without duplicating
  saveGuestDecision("67bb8e7d206f4a38b9c1d002", "right", {
    storage,
    timestamp: 1700000003000,
  });
  const updated = loadGuestDecisions(storage);
  assert.equal(updated.length, 2);
  assert.equal(
    updated.find((d) => d.internshipId === "67bb8e7d206f4a38b9c1d002")?.decision,
    "accepted"
  );

  clearGuestDecisions(storage);
  assert.deepEqual(loadGuestDecisions(storage), []);
});

test("guest storage helpers handle corrupted JSON, wrong version, and throwing storage", () => {
  assert.deepEqual(
    loadGuestDecisions(createMemoryStorage({ [GUEST_DECISIONS_STORAGE_KEY]: "{not-json" })),
    []
  );
  assert.deepEqual(
    loadGuestDecisions(
      createMemoryStorage({
        [GUEST_DECISIONS_STORAGE_KEY]: JSON.stringify({ version: 99, decisions: [{ internshipId: "1", decision: "accepted", timestamp: 1 }] }),
      })
    ),
    []
  );
  const throwingStorage = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.deepEqual(loadGuestDecisions(throwingStorage), []);
  const res = saveGuestDecision("abc", "accepted", { storage: throwingStorage, timestamp: 100 });
  assert.equal(res.length, 1);
  assert.doesNotThrow(() => clearGuestDecisions(throwingStorage));
});

test("login-required prompts cover save, unsave, and details with safe returnTo URLs", () => {
  for (const action of ["save", "unsave", "details"]) {
    const result = resolveGuestActionAttempt({
      accessToken: "",
      action,
      returnTo: "/internships",
    });
    assert.equal(result.blocked, true);
    assert.equal(result.prompt.loginPath, "/login?returnTo=%2Finternships");
    assert.match(result.prompt.title, /log in required/i);
  }

  assert.match(getGuestLoginBannerContent("details").title, /details/i);
  assert.equal(sanitizeReturnPath("/internships"), "/internships");
  assert.equal(sanitizeReturnPath("/internships?mode=remote"), "/internships?mode=remote");
  assert.equal(sanitizeReturnPath("//evil.example/phish"), null);
  assert.equal(sanitizeReturnPath("https://evil.example"), null);
  assert.equal(sanitizeReturnPath("/\\evil"), null);
  assert.equal(sanitizeReturnPath("javascript:alert(1)"), null);
  assert.equal(buildLoginUrlWithReturn("//evil.example"), "/login");
  assert.equal(buildLoginUrlWithReturn("/internships"), "/login?returnTo=%2Finternships");

  // Return browsing position helpers
  const session = createMemoryStorage();
  saveReturnInternshipId("card-2", session);
  const consumed = consumeReturnInternshipId(session);
  assert.equal(consumed, "card-2");
  assert.equal(consumeReturnInternshipId(session), null);
  assert.deepEqual(
    prioritizeReturnCard([{ id: "card-1" }, { id: "card-2" }, { id: "card-3" }], consumed).map(
      (c) => c.id
    ),
    ["card-2", "card-1", "card-3"]
  );
});

test("shared-browser detection asks for confirmation only when another account used the browser", () => {
  assert.equal(
    needsGuestImportConfirmation({ lastAccountId: "userA", currentUserId: "userB", decisionCount: 2 }),
    true
  );
  assert.equal(
    needsGuestImportConfirmation({ lastAccountId: "userA", currentUserId: "userA", decisionCount: 2 }),
    false
  );
  assert.equal(
    needsGuestImportConfirmation({ lastAccountId: null, currentUserId: "userB", decisionCount: 2 }),
    false
  );
  assert.equal(
    needsGuestImportConfirmation({ lastAccountId: "userA", currentUserId: "userB", decisionCount: 0 }),
    false
  );
});

test("syncGuestDecisionsToAccount retains decisions on failure and clears only on confirmed success", async () => {
  const storage = createMemoryStorage();
  recordLastAccountId("userA", storage);
  saveGuestDecision("67bb8e7d206f4a38b9c1d001", "accepted", { storage, timestamp: 100 });
  saveGuestDecision("67bb8e7d206f4a38b9c1d002", "rejected", { storage, timestamp: 200 });

  let calls = 0;
  // Different account requires confirmation first
  const needsConfirm = await syncGuestDecisionsToAccount({
    storage,
    currentUserId: "userB",
    syncFn: async () => {
      calls += 1;
      return { success: true };
    },
  });
  assert.equal(needsConfirm.status, "needs_confirmation");
  assert.equal(calls, 0);
  assert.equal(loadGuestDecisions(storage).length, 2);

  // Network error keeps guest decisions intact for retry
  const failed = await syncGuestDecisionsToAccount({
    storage,
    currentUserId: "userB",
    confirmed: true,
    syncFn: async () => {
      calls += 1;
      throw new Error("Network unavailable");
    },
  });
  assert.equal(failed.status, "error");
  assert.equal(calls, 1);
  assert.equal(loadGuestDecisions(storage).length, 2);

  // Non-success response also keeps guest decisions intact
  const rejected = await syncGuestDecisionsToAccount({
    storage,
    currentUserId: "userB",
    confirmed: true,
    syncFn: async () => {
      calls += 1;
      return { success: false, message: "Server busy" };
    },
  });
  assert.equal(rejected.status, "error");
  assert.equal(calls, 2);
  assert.equal(loadGuestDecisions(storage).length, 2);

  // Retry succeeds -> clears guest decisions and updates lastAccountId
  const synced = await syncGuestDecisionsToAccount({
    storage,
    currentUserId: "userB",
    confirmed: true,
    syncFn: async (decisions) => {
      calls += 1;
      assert.equal(decisions.length, 2);
      return { success: true, data: { synced: 2, alreadyRecorded: 0, ignored: 0 } };
    },
  });
  assert.equal(synced.status, "synced");
  assert.equal(synced.synced, 2);
  assert.equal(calls, 3);
  assert.deepEqual(loadGuestDecisions(storage), []);
  assert.equal(getLastAccountId(storage), "userB");
  assert.equal(storage.getItem(LAST_ACCOUNT_STORAGE_KEY), "userB");
});

test("syncGuestInternshipDecisions controller derives user from req.user.id, is idempotent, and never creates Applications", async () => {
  const controllerSource = await readFile(
    new URL("../api/src/controllers/internshipActionController.js", import.meta.url),
    "utf8"
  );
  assert.doesNotMatch(controllerSource, /import\s+Application\b/);

  const originalUserFindById = User.findById;
  const originalInternshipFind = Internship.find;
  const originalCountDocuments = InternshipAction.countDocuments;
  const originalActionFind = InternshipAction.find;
  const originalFindOneAndUpdate = InternshipAction.findOneAndUpdate;

  const authedUserId = "67bb8e7d206f4a38b9c1d900";
  const spoofedUserId = "67bb8e7d206f4a38b9c1d999";
  const idNew = "67bb8e7d206f4a38b9c1d001";
  const idExisting = "67bb8e7d206f4a38b9c1d002";
  const idInactive = "67bb8e7d206f4a38b9c1d003";
  const idRace = "67bb8e7d206f4a38b9c1d004";

  const persisted = new Map([
    [`${authedUserId}:${idExisting}`, "rejected"],
  ]);
  const writeCalls = [];

  User.findById = (id) => {
    assert.equal(id, authedUserId);
    return {
      select: async () => ({
        _id: authedUserId,
        role: "student",
        collegeIdVerified: true,
        studentVerificationStatus: "approved",
      }),
    };
  };
  Internship.find = () => ({
    select: () => ({
      lean: async () => [{ _id: idNew }, { _id: idExisting }, { _id: idRace }],
    }),
  });
  InternshipAction.countDocuments = async () => 1;
  InternshipAction.find = (query) => {
    assert.equal(query.user, authedUserId);
    return {
      select: () => ({
        lean: async () => {
          const rows = [];
          for (const [key, decision] of persisted.entries()) {
            const [user, internship] = key.split(":");
            if (user === authedUserId) rows.push({ internship, decision });
          }
          return rows;
        },
      }),
    };
  };
  InternshipAction.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter.user, authedUserId);
    assert.notEqual(filter.user, spoofedUserId);
    writeCalls.push({ filter, update });
    if (filter.internship === idRace) {
      const err = new Error("duplicate key");
      err.code = 11000;
      throw err;
    }
    persisted.set(`${filter.user}:${filter.internship}`, update.$set.decision);
    return { user: filter.user, internship: filter.internship, decision: update.$set.decision };
  };

  try {
    // Rejects non-array decisions
    const badRes = createMockRes();
    await syncGuestInternshipDecisions(
      { user: { id: authedUserId, role: "student" }, body: { userId: spoofedUserId, decisions: "nope" } },
      badRes,
      (err) => {
        throw err;
      }
    );
    assert.equal(badRes.statusCode, 400);

    // Rejects oversized batches (>100)
    const bigRes = createMockRes();
    await syncGuestInternshipDecisions(
      {
        user: { id: authedUserId, role: "student" },
        body: { decisions: Array.from({ length: 101 }, () => ({ internshipId: idNew, decision: "accepted" })) },
      },
      bigRes,
      (err) => {
        throw err;
      }
    );
    assert.equal(bigRes.statusCode, 400);

    // First sync: ignores invalid & inactive, skips existing, handles E11000 race, deduplicates latest timestamp
    const firstRes = createMockRes();
    await syncGuestInternshipDecisions(
      {
        user: { id: authedUserId, role: "student" },
        body: {
          userId: spoofedUserId,
          decisions: [
            { internshipId: idNew, decision: "skipped", timestamp: 100 },
            { internshipId: idNew, decision: "accepted", timestamp: 200 },
            { internshipId: idExisting, decision: "accepted", timestamp: 300 },
            { internshipId: idInactive, decision: "accepted", timestamp: 400 },
            { internshipId: idRace, decision: "rejected", timestamp: 500 },
            { internshipId: "not-an-object-id", decision: "accepted", timestamp: 600 },
          ],
        },
      },
      firstRes,
      (err) => {
        throw err;
      }
    );

    assert.equal(firstRes.statusCode, 200);
    assert.equal(firstRes.body.success, true);
    assert.deepEqual(firstRes.body.data, {
      synced: 1,
      alreadyRecorded: 2,
      ignored: 2,
      totalProcessed: 4,
    });
    assert.equal(persisted.get(`${authedUserId}:${idNew}`), "accepted");
    // Existing account decision must not be overwritten
    assert.equal(persisted.get(`${authedUserId}:${idExisting}`), "rejected");
    assert.equal(writeCalls.length, 2);

    // Retrying the same payload is completely idempotent (0 new writes for idNew)
    const retryRes = createMockRes();
    await syncGuestInternshipDecisions(
      {
        user: { id: authedUserId, role: "student" },
        body: {
          decisions: [
            { internshipId: idNew, decision: "accepted", timestamp: 200 },
            { internshipId: idExisting, decision: "accepted", timestamp: 300 },
          ],
        },
      },
      retryRes,
      (err) => {
        throw err;
      }
    );
    assert.equal(retryRes.statusCode, 200);
    assert.deepEqual(retryRes.body.data, {
      synced: 0,
      alreadyRecorded: 2,
      ignored: 0,
      totalProcessed: 2,
    });
    assert.equal(writeCalls.length, 2);
  } finally {
    User.findById = originalUserFindById;
    Internship.find = originalInternshipFind;
    InternshipAction.countDocuments = originalCountDocuments;
    InternshipAction.find = originalActionFind;
    InternshipAction.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

function makeCompleteStudent(overrides = {}) {
  return {
    _id: "67bb8e7d206f4a38b9c1d910",
    role: "student",
    name: "Asha Student",
    username: "asha-student",
    headline: "CS Undergrad building web apps",
    email: "asha@example.test",
    emailVerified: true,
    phone: "+919876543210",
    location: "Bengaluru",
    profileIcon: "/uploads/avatars/asha.png",
    college: "IIT Example",
    course: "B.Tech",
    branch: "Computer Science",
    graduationYear: 2027,
    experienceLevel: "Fresher",
    resumeUrl: "/uploads/resumes/asha.pdf",
    completionPercentage: 100,
    collegeIdVerified: false,
    studentVerificationStatus: "not_submitted",
    ...overrides,
  };
}

test("application requires ID-card approval while email, photo, and 100% profile do not substitute", async () => {
  const origUserFindById = User.findById;
  const origInternshipFindById = Internship.findById;
  const origInternshipUpdate = Internship.findByIdAndUpdate;
  const origAppFindOne = Application.findOne;
  const origAppCreate = Application.create;

  let currentStudent = null;
  let createCalls = 0;

  User.findById = async () => currentStudent;
  Internship.findById = async () => ({
    _id: "67bb8e7d206f4a38b9c1d010",
    role: "Frontend Intern",
    company: "Acme Labs",
    postedBy: "67bb8e7d206f4a38b9c1d099",
    status: "active",
    applicationQuestions: [],
  });
  Internship.findByIdAndUpdate = async () => ({});
  Application.findOne = async () => null;
  Application.create = async (doc) => {
    createCalls += 1;
    return { _id: `app-${createCalls}`, ...doc };
  };

  try {
    // Unverified, pending, rejected, and on_hold students are all blocked with 403 VERIFICATION_REQUIRED
    for (const status of ["not_submitted", "pending", "rejected", "on_hold"]) {
      currentStudent = makeCompleteStudent({
        studentVerificationStatus: status,
        collegeIdVerified: false,
      });

      const uiReq = evaluateStudentApplicationRequirements(currentStudent);
      assert.equal(uiReq.canApply, false, `UI must block ${status} student from applying`);
      assert.equal(uiReq.code, "VERIFICATION_REQUIRED");
      assert.equal(uiReq.verificationApproved, false);

      const res = createMockRes();
      await applicationController.apply(
        {
          user: { id: currentStudent._id, role: "student" },
          body: { internshipId: "67bb8e7d206f4a38b9c1d010" },
        },
        res,
        (err) => {
          throw err;
        }
      );
      assert.equal(res.statusCode, 403, `API must block ${status} student from applying`);
      assert.equal(res.body.code, "VERIFICATION_REQUIRED");
      assert.equal(createCalls, 0);
    }

    // Verified ID-card student with complete profile can apply successfully
    currentStudent = makeCompleteStudent({
      studentVerificationStatus: "approved",
      collegeIdVerified: true,
    });
    const verifiedUi = evaluateStudentApplicationRequirements(currentStudent);
    assert.equal(verifiedUi.canApply, true);
    assert.equal(verifiedUi.verificationApproved, true);

    const okRes = createMockRes();
    await applicationController.apply(
      {
        user: { id: currentStudent._id, role: "student" },
        body: { internshipId: "67bb8e7d206f4a38b9c1d010" },
      },
      okRes,
      (err) => {
        throw err;
      }
    );
    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.success, true);
    assert.equal(createCalls, 1);
  } finally {
    User.findById = origUserFindById;
    Internship.findById = origInternshipFindById;
    Internship.findByIdAndUpdate = origInternshipUpdate;
    Application.findOne = origAppFindOne;
    Application.create = origAppCreate;
  }
});

test("signed-in unverified students can save/unsave and view details, while guests stay login-gated", async () => {
  const origUserFindById = User.findById;
  const origInternshipFindOne = Internship.findOne;
  const origInternshipFindById = Internship.findById;
  const origActionCount = InternshipAction.countDocuments;
  const origActionFind = InternshipAction.find;
  const origActionUpdate = InternshipAction.findOneAndUpdate;

  const internshipId = "67bb8e7d206f4a38b9c1d010";
  const studentId = "67bb8e7d206f4a38b9c1d910";
  let currentStudent = makeCompleteStudent({
    _id: studentId,
    studentVerificationStatus: "pending",
    collegeIdVerified: false,
  });

  User.findById = () => ({ select: async () => currentStudent });
  Internship.findOne = async () => ({ _id: internshipId, role: "Backend Intern", status: "active" });
  Internship.findById = () => ({
    lean: async () => ({ _id: internshipId, role: "Backend Intern", status: "active" }),
  });
  InternshipAction.countDocuments = async () => 0;
  InternshipAction.find = () => ({
    populate: () => ({
      sort: async () => [{ internship: { _id: internshipId, role: "Backend Intern" }, saved: true, decision: null }],
    }),
  });
  InternshipAction.findOneAndUpdate = async (_filter, update) => ({
    user: studentId,
    internship: internshipId,
    saved: Boolean(update.$set?.saved),
    decision: null,
  });

  try {
    // Guests are still blocked from details and receive login prompt for save/details
    const guestDetailRes = createMockRes();
    await internshipDetails(
      { params: { id: internshipId }, user: null },
      guestDetailRes,
      (err) => {
        throw err;
      }
    );
    assert.equal(guestDetailRes.statusCode, 401);
    assert.equal(guestDetailRes.body.code, "LOGIN_REQUIRED");

    for (const action of ["saved", "details"]) {
      const prompt = resolveGuestActionAttempt({
        accessToken: "",
        action,
        returnTo: "/internships",
      });
      assert.equal(prompt.blocked, true);
      assert.equal(prompt.prompt.loginPath, "/login?returnTo=%2Finternships");
    }

    // Signed-in unverified, pending, and rejected students can save, unsave, view saved, and open details
    for (const status of ["not_submitted", "pending", "rejected"]) {
      currentStudent = makeCompleteStudent({
        _id: studentId,
        studentVerificationStatus: status,
        collegeIdVerified: false,
      });

      const uiEligibility = deriveStudentEligibilityFromUser(currentStudent);
      assert.equal(uiEligibility.canOpenDetails, true);
      assert.equal(uiEligibility.canSaveInternships, true);
      assert.equal(uiEligibility.canViewSavedInternships, true);
      assert.equal(uiEligibility.canApply, false);

      assert.equal(resolveStudentActionGate({ eligibility: uiEligibility, action: "details" }).blocked, false);
      assert.equal(resolveStudentActionGate({ eligibility: uiEligibility, action: "saved" }).blocked, false);
      assert.equal(resolveStudentActionGate({ eligibility: uiEligibility, action: "apply" }).blocked, true);

      const detailRes = createMockRes();
      await internshipDetails(
        { params: { id: internshipId }, user: { id: studentId, role: "student" } },
        detailRes,
        (err) => {
          throw err;
        }
      );
      assert.equal(detailRes.statusCode, 200);
      assert.equal(detailRes.body.success, true);

      const saveRes = createMockRes();
      await updateInternshipAction(
        { params: { id: internshipId }, body: { action: "saved" }, user: { id: studentId, role: "student" } },
        saveRes,
        (err) => {
          throw err;
        }
      );
      assert.equal(saveRes.statusCode, 200);
      assert.equal(saveRes.body.data.saved, true);

      const unsaveRes = createMockRes();
      await updateInternshipAction(
        { params: { id: internshipId }, body: { action: "unsaved" }, user: { id: studentId, role: "student" } },
        unsaveRes,
        (err) => {
          throw err;
        }
      );
      assert.equal(unsaveRes.statusCode, 200);
      assert.equal(unsaveRes.body.data.saved, false);

      const savedListRes = createMockRes();
      await getMyInternshipActions(
        { user: { id: studentId, role: "student" }, query: { tab: "saved" } },
        savedListRes,
        (err) => {
          throw err;
        }
      );
      assert.equal(savedListRes.statusCode, 200);
      assert.equal(savedListRes.body.data.length, 1);
    }
  } finally {
    User.findById = origUserFindById;
    Internship.findOne = origInternshipFindOne;
    Internship.findById = origInternshipFindById;
    InternshipAction.countDocuments = origActionCount;
    InternshipAction.find = origActionFind;
    InternshipAction.findOneAndUpdate = origActionUpdate;
  }
});

test("verification return-path helpers preserve safe internship links and block open redirects", () => {
  const target = "/internships/details?id=67bb8e7d206f4a38b9c1d010&apply=1";
  assert.equal(
    buildVerificationUrlWithReturn(target),
    "/verification?returnTo=%2Finternships%2Fdetails%3Fid%3D67bb8e7d206f4a38b9c1d010%26apply%3D1"
  );
  assert.equal(buildVerificationUrlWithReturn("https://evil.example"), "/verification");
  assert.equal(buildVerificationUrlWithReturn("//evil.example/x"), "/verification");

  const session = createMemoryStorage();
  assert.equal(saveVerificationReturnPath(target, session), target);
  assert.equal(getVerificationReturnPath(session), target);
  assert.equal(saveVerificationReturnPath("//evil.example", session), null);
  clearVerificationReturnPath(session);
  assert.equal(getVerificationReturnPath(session), null);
});

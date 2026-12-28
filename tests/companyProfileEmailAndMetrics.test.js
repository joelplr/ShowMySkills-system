import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import User from '../api/src/models/User.js';
import { OtpVerification } from '../api/src/models/OtpVerification.js';
import { validateRoleSettingsPayload } from '../api/src/utils/roleSettingsPolicy.js';
import { sanitizeProfileUpdate } from '../api/src/utils/profileUpdateSanitizer.js';
import { validateProfileUpdate } from '../api/src/validators/authValidator.js';
import { userService } from '../api/src/services/userService.js';
import { emailService } from '../api/src/services/emailService.js';
import { authController } from '../api/src/controllers/authController.js';

function createResMock() {
  return {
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
}

test('Schema: User supports companyProfile.contactEmail and OtpVerification excludes email_change', () => {
  const contactEmailPath = User.schema.paths['companyProfile.contactEmail'];
  assert.ok(contactEmailPath, 'companyProfile.contactEmail must exist on User schema');
  assert.strictEqual(contactEmailPath.instance, 'String');

  const otpTypePath = OtpVerification.schema.paths.type;
  assert.ok(!otpTypePath.enumValues.includes('email_change'), 'email_change OTP type must be removed');
});

test('Policy & Sanitizer: allows company contactEmail while blocking direct unverified login email edits', () => {
  const existingCompany = { role: 'company', email: 'login@acme.com' };

  assert.doesNotThrow(() =>
    validateRoleSettingsPayload('company', { contactEmail: 'hr@acme.com' }, existingCompany)
  );
  assert.doesNotThrow(() =>
    validateRoleSettingsPayload('company', { companyProfile: { contactEmail: 'careers@acme.com' } }, existingCompany)
  );
  assert.throws(
    () => validateRoleSettingsPayload('company', { email: 'hijack@acme.com' }, existingCompany),
    /cannot be changed directly/
  );
  assert.throws(
    () => validateRoleSettingsPayload('college', { collegeProfile: { contactEmail: 'bad@college.edu' } }, { role: 'college', email: 'tpo@college.edu' }),
    /cannot be modified via settings/
  );

  const sanitized = sanitizeProfileUpdate({
    companyProfile: { companyName: 'Acme', contactEmail: 'jobs@acme.com', isVerified: true },
  });
  assert.strictEqual(sanitized.companyProfile.contactEmail, 'jobs@acme.com');
  assert.strictEqual(sanitized.companyProfile.isVerified, undefined);
});

test('Validator: validates contactEmail format and allows clearing it', () => {
  let nextCalled = false;
  let res = createResMock();
  validateProfileUpdate({ body: { contactEmail: 'hiring@xyphx.com' } }, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, true);

  nextCalled = false;
  res = createResMock();
  validateProfileUpdate({ body: { contactEmail: '' } }, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, true);

  nextCalled = false;
  res = createResMock();
  validateProfileUpdate({ body: { contactEmail: 'not-an-email' } }, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(res.statusCode, 400);

  nextCalled = false;
  res = createResMock();
  validateProfileUpdate({ body: { companyProfile: { contactEmail: 'bad@' } } }, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(res.statusCode, 400);
});

test('updateProfile: persists normalized companyProfile.contactEmail without touching login email', async (t) => {
  const originalFindById = User.findById;
  const originalFindByIdAndUpdate = User.findByIdAndUpdate;
  let capturedSet = null;

  const companyDoc = {
    _id: '64f1a2b3c4d5e6f7a8b9c222',
    role: 'company',
    email: 'owner@acme.com',
    companyProfile: { companyName: 'Acme', contactEmail: '' },
    toObject() {
      return { ...this };
    },
  };

  t.after(() => {
    User.findById = originalFindById;
    User.findByIdAndUpdate = originalFindByIdAndUpdate;
  });

  User.findById = () => ({ select: async () => companyDoc });
  User.findByIdAndUpdate = (_id, update) => {
    capturedSet = update.$set;
    return {
      select: async () => ({
        ...companyDoc,
        companyProfile: {
          ...companyDoc.companyProfile,
          contactEmail: update.$set['companyProfile.contactEmail'],
        },
      }),
    };
  };

  const result = await userService.updateProfile(companyDoc._id, {
    contactEmail: '  Hiring@Acme.COM  ',
  });
  assert.strictEqual(capturedSet['companyProfile.contactEmail'], 'hiring@acme.com');
  assert.strictEqual(capturedSet.email, undefined);
  assert.strictEqual(result.companyProfile.contactEmail, 'hiring@acme.com');
});

test('Login email change endpoints, service methods, and client helpers are removed', () => {
  assert.strictEqual(userService.requestEmailChange, undefined);
  assert.strictEqual(userService.confirmEmailChange, undefined);
  assert.strictEqual(emailService.sendEmailChangeOtp, undefined);
  assert.strictEqual(authController.requestEmailChange, undefined);
  assert.strictEqual(authController.confirmEmailChange, undefined);

  const authRoutesSource = fs.readFileSync(path.resolve(process.cwd(), 'api/src/routes/authRoutes.js'), 'utf8');
  assert.ok(!authRoutesSource.includes('/email-change/request'), 'email-change request route must be removed');
  assert.ok(!authRoutesSource.includes('/email-change/confirm'), 'email-change confirm route must be removed');

  const apiClientSource = fs.readFileSync(path.resolve(process.cwd(), 'web/src/services/apiClient.js'), 'utf8');
  assert.ok(!apiClientSource.includes('requestEmailChange'), 'requestEmailChange client method must be removed');
  assert.ok(!apiClientSource.includes('confirmEmailChange'), 'confirmEmailChange client method must be removed');
});

test('Company Profile Page JSX: removes Verified Enterprise Partner, dummy metrics, login email change UI, and keeps contactEmail + real APIs', () => {
  const pagePath = path.resolve(process.cwd(), 'web/src/app/company/profile/page.jsx');
  const source = fs.readFileSync(pagePath, 'utf8');

  assert.ok(!source.includes('Verified Enterprise Partner'), 'Verified Enterprise Partner badge must be removed');
  assert.ok(!source.includes('5.0 / 5.0'), 'Dummy 5.0 / 5.0 rating must be removed');
  assert.ok(!source.includes('0% Rate'), 'Dummy 0% Rate PPO conversion must be removed');
  assert.ok(source.includes('status=active'), 'Must fetch real active postings');
  assert.ok(source.includes('/applications/company-applications'), 'Must fetch real company applications for hired count');
  assert.ok(source.includes('contactEmail'), 'Must support separate contactEmail');
  assert.ok(!source.includes('requestEmailChange'), 'Must not call requestEmailChange');
  assert.ok(!source.includes('confirmEmailChange'), 'Must not call confirmEmailChange');
  assert.ok(!source.includes('Change Login Email'), 'Must not render Change Login Email action');
  assert.ok(!source.includes('await apiRequest("/auth/me", "PUT", payload);\n    } catch {}'), 'Must not silently swallow PUT /auth/me errors');
});

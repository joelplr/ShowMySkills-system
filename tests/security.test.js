import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  noSqlSanitizer,
  xssSanitizer,
  hppProtection,
  corsOptions,
  globalRateLimiter,
  authRateLimiter,
  refreshRateLimiter,
  otpRateLimiter,
  submissionRateLimiter,
  clickRateLimiter,
  shouldSkipGlobalRateLimit,
  parsePositiveIntEnv,
  parseTrustProxyEnv,
} from '../api/src/middleware/security.js';
import { authService, tokenStorage } from '../web/src/services/apiClient.js';

test('Security Middleware: NoSQL Injection operator stripping', () => {
  const req = {
    body: {
      username: 'student1',
      password: { $gt: '' }, // malicious operator
      nested: {
        normal: 'value',
        $where: 'sleep(5000)',
        'dotted.field': 'injection',
      },
    },
    query: {
      email: 'test@example.com',
      $regex: '.*',
    },
    params: {
      id: '123',
    },
  };

  noSqlSanitizer(req, {}, () => {});

  assert.strictEqual(req.body.username, 'student1');
  assert.strictEqual(req.body.password.$gt, undefined);
  assert.strictEqual(req.body.nested.$where, undefined);
  assert.strictEqual(req.body.nested['dotted.field'], undefined);
  assert.strictEqual(req.body.nested.normal, 'value');
  assert.strictEqual(req.query.$regex, undefined);
  assert.strictEqual(req.query.email, 'test@example.com');
  assert.strictEqual(req.params.id, '123');
});

test('Security Middleware: XSS payload stripping from input strings', () => {
  const req = {
    body: {
      bio: 'Normal text <script>alert("pwned")</script> more text',
      headline: 'Engineer javascript:evilCode()',
      imgTag: 'Image <img src="x" onerror="stealCookies()">',
      safeField: 'Frontend Developer | React & Next.js',
    },
  };

  xssSanitizer(req, {}, () => {});

  assert.strictEqual(req.body.bio.includes('<script>'), false);
  assert.strictEqual(req.body.bio.includes('</script>'), false);
  assert.strictEqual(req.body.headline.includes('javascript:'), false);
  assert.strictEqual(req.body.imgTag.includes('onerror='), false);
  assert.strictEqual(req.body.safeField, 'Frontend Developer | React & Next.js');
});

test('Security Middleware: HTTP Parameter Pollution (HPP) single-value enforcement', () => {
  const req = {
    query: {
      page: ['1', '2'], // Polluted array parameter
      limit: '10',
      search: ['foo', 'bar'],
    },
  };

  hppProtection(req, {}, () => {});

  assert.strictEqual(typeof req.query.page, 'string');
  assert.strictEqual(req.query.page, '2'); // Resolves to latest scalar value
  assert.strictEqual(typeof req.query.search, 'string');
  assert.strictEqual(req.query.search, 'bar');
  assert.strictEqual(req.query.limit, '10');
});

test('Security Middleware: Rate limiters properly configured with window and limits', () => {
  assert.ok(globalRateLimiter);
  assert.ok(authRateLimiter);
  assert.ok(refreshRateLimiter);
  assert.ok(otpRateLimiter);
  assert.ok(submissionRateLimiter);
  assert.ok(clickRateLimiter);
  assert.ok(corsOptions.exposedHeaders.includes('Retry-After'));
});

test('Security Middleware: globalRateLimiter skips preflight, health, and dedicated auth-limited routes only', () => {
  // Skipped
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'OPTIONS', path: '/internships' }), true);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'GET', path: '/health' }), true);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'GET', path: '/health/live' }), true);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'POST', path: '/auth/login' }), true);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'POST', path: '/auth/login/' }), true);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'POST', path: '/auth/google' }), true);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'POST', path: '/auth/refresh' }), true);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'POST', path: '/auth/register' }), true);

  // Not skipped (including prefix-bypass attempts)
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'GET', path: '/internships' }), false);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'GET', path: '/applications/my-applications' }), false);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'GET', path: '/users/profile' }), false);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'GET', path: '/health/extra' }), false);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'POST', path: '/auth/login/bypass' }), false);
  assert.strictEqual(shouldSkipGlobalRateLimit({ method: 'GET', path: '/auth/me' }), false);
});

test('Security Middleware: parseTrustProxyEnv and parsePositiveIntEnv validate inputs safely', () => {
  assert.strictEqual(parseTrustProxyEnv(undefined), 1);
  assert.strictEqual(parseTrustProxyEnv(''), 1);
  assert.strictEqual(parseTrustProxyEnv('2'), 2);
  assert.strictEqual(parseTrustProxyEnv('false'), false);
  assert.strictEqual(parseTrustProxyEnv('0'), false);
  assert.strictEqual(parseTrustProxyEnv('invalid'), 1);
  assert.strictEqual(parseTrustProxyEnv('-1'), 1);

  assert.strictEqual(parsePositiveIntEnv('500', 1000), 500);
  assert.strictEqual(parsePositiveIntEnv('0', 1000), 1000);
  assert.strictEqual(parsePositiveIntEnv('-5', 1000), 1000);
  assert.strictEqual(parsePositiveIntEnv('abc', 1000), 1000);
  assert.strictEqual(parsePositiveIntEnv(undefined, 1000), 1000);
});

test('Auth routes use refreshRateLimiter and GoogleContinue maps 429 cleanly', () => {
  const authRoutesSource = fs.readFileSync(path.resolve(process.cwd(), 'api/src/routes/authRoutes.js'), 'utf8');
  assert.ok(
    authRoutesSource.includes("router.post('/refresh', refreshRateLimiter, authController.refresh)"),
    '/refresh must use dedicated refreshRateLimiter'
  );

  const googleSource = fs.readFileSync(path.resolve(process.cwd(), 'web/src/features/auth/GoogleContinue.jsx'), 'utf8');
  assert.ok(googleSource.includes('status === 429'), 'GoogleContinue must handle HTTP 429 cleanly');
  assert.ok(
    googleSource.includes('Too many sign-in attempts right now'),
    'GoogleContinue must display friendly rate-limit copy'
  );
});

test('authService.getCurrentUser deduplicates concurrent in-flight /auth/me requests', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalGetAccessToken = tokenStorage.getAccessToken;
  let calls = 0;

  t.after(() => {
    globalThis.fetch = originalFetch;
    tokenStorage.getAccessToken = originalGetAccessToken;
  });

  tokenStorage.getAccessToken = () => 'tok-dedupe-1';
  globalThis.fetch = async (url) => {
    if (String(url).includes('/auth/me')) {
      calls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ success: true, data: { id: 'u1', name: 'Test User' } }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const [u1, u2, u3] = await Promise.all([
    authService.getCurrentUser(),
    authService.getCurrentUser(),
    authService.getCurrentUser(),
  ]);

  assert.strictEqual(calls, 1, 'Concurrent /auth/me calls must share one network request');
  assert.strictEqual(u1.id, 'u1');
  assert.strictEqual(u2.id, 'u1');
  assert.strictEqual(u3.id, 'u1');
});

test('Security Policy: CORS allows legitimate client origins', () => {
  let allowed = false;
  corsOptions.origin('https://showmyskills.xyphx.com', (err, allow) => {
    if (!err && allow) allowed = true;
  });
  assert.strictEqual(allowed, true);

  let localhostAllowed = false;
  corsOptions.origin('http://localhost:3000', (err, allow) => {
    if (!err && allow) localhostAllowed = true;
  });
  assert.strictEqual(localhostAllowed, true);
});

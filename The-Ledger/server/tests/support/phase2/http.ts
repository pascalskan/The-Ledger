/** The routes of section 6 as the gate calls them, and the answers of 6.4, typed from the specification. */
import type { Express } from 'express';
import request, { type Response, type Test } from 'supertest';
import { expect } from 'vitest';
import type { Harness } from '../harness.ts';
import { TEST_APP_ORIGIN } from '../keys.ts';
import { FIXTURE_PASSWORD, fixtureTotpSecret, type SeededUser } from '../users.ts';
import { identityApp, type IdentityApp, type IdentityAppOptions } from './identity-app.ts';
import { totpCode, totpStep, wrongCode } from './totp.ts';

export const AUTH = '/api/v1/auth';

/** 6.4: status and message by code. `null`: the row asserts no message (Phase 0 keeps it, or it has two). */
export const ERRORS = {
  VALIDATION_ERROR: [400, null],
  INVALID_LINK: [400, 'This link is not valid or has expired.'],
  INVALID_CREDENTIALS: [401, 'The e-mail address or password is not correct.'],
  UNAUTHENTICATED: [401, null],
  TOKEN_EXPIRED: [401, null],
  INVALID_CHALLENGE: [401, 'Sign in again.'],
  FORBIDDEN: [403, null],
  PASSWORD_REQUIRED: [403, 'Enter your password to continue.'],
  PASSWORD_INCORRECT: [403, 'That password is not correct.'],
  RECOVERY_WAIT: [403, 'You recently replaced your authenticator using a recovery code. This action is not allowed for 24 hours.'],
  CODE_EXPIRED: [403, 'That code has expired. Ask for a new one.'],
  CODE_REQUIRED: [403, 'Enter a code from your authenticator app.'],
  CODE_INCORRECT: [403, null],
  OPERATOR_ONLY: [403, "A CEO's two-factor sign-in is reset by the system operator."],
  TENANT_SUSPENDED: [403, 'This account is suspended.'],
  TENANT_TERMINATED: [403, 'This account has been closed.'],
  NOT_FOUND: [404, null],
  REFRESH_SUPERSEDED: [409, 'This request was overtaken. Try again.'],
  TOO_MANY_ATTEMPTS: [429, null],
  EMAIL_CODE_WAIT: [429, 'Please wait before asking for another code. A code already sent works for 10 minutes, in the screen where you asked for it. If you did not ask for these, someone else may know your password.'],
  TWO_FACTOR_LOCKED: [429, 'Too many wrong codes. Use a recovery code, or ask for two-factor sign-in to be reset.'],
  SERVICE_BUSY: [503, 'The service is busy. Please try again.'],
  EMAIL_UNAVAILABLE: [503, 'We could not send your sign-in code. Wait a minute and try again. A code that arrives from this attempt will not work.'],
  EMAIL_NOT_SET_UP: [503, 'Sign-in codes cannot be sent yet, so site workers cannot sign in.'],
  USER_DEACTIVATED: [409, 'This account is archived.'],
  LAST_ACTIVE_CEO: [409, 'A company must keep at least one active CEO.'],
  ADDRESS_IN_USE: [409, 'That e-mail address cannot be used.'],
  ADDRESS_ARCHIVED: [409, 'That address belongs to an archived account. Reactivate that account instead.'],
  NOT_ARCHIVED: [409, 'This account is not archived.'],
  NOT_INVITED: [409, 'This user is not waiting for an invitation.'],
  ACCOUNT_LIMIT: [429, 'Too many accounts have been created today. Try again later.'],
  INVITATION_LIMIT: [429, 'Too many links have been requested for this address. Try again later.'],
} as const;

export type ErrorCode = keyof typeof ERRORS;

export const BLOCKED_SIGN_IN = 'Too many attempts. Try again later.';
export const BLOCKED_EMAIL_CODE =
  'Too many wrong codes. Try again later. If that was not you, someone else may know your password: use Forgot password on the sign-in page.';
export const APP_CODE_WRONG = 'That code is not right. Wait for a new code and try again.';
export const EMAIL_CODE_WRONG = 'That code is not right. Check the e-mail, or ask for a new code.';
export const COOKIE = 'ledger_refresh';

export function expectError(res: Response, code: ErrorCode, message?: string): void {
  const [status, fixed] = ERRORS[code];
  expect([res.status, res.body?.error?.code]).toEqual([status, code]);
  const expected = message ?? fixed;
  if (expected !== null) expect(res.body.error.message).toBe(expected);
}

export interface Sent {
  /** `null`: no header. Default: the configured origin. */
  readonly origin?: string | null;
  /** The value of `ledger_refresh`, or a whole header. */
  readonly cookie?: string;
  readonly cookieHeader?: string;
  readonly token?: string;
}

/** A supertest request is sent only when it is awaited: a request that is to be held must be started with this. */
export function start(test: Test): Promise<Response> {
  const sent = test.then((res) => res);
  sent.catch(() => undefined);
  return sent;
}

export interface Cookie {
  readonly value: string;
  /** The attributes as sent, lower-cased names. */
  readonly attributes: Record<string, string>;
}

export function refreshCookie(res: Response): Cookie | undefined {
  const headers = (res.headers['set-cookie'] ?? []) as unknown as string[];
  const found = headers.filter((header) => header.startsWith(`${COOKIE}=`));
  if (found.length === 0) return undefined;
  expect(found).toHaveLength(1);
  const [pair, ...rest] = found[0]!.split(/;\s*/);
  return {
    value: decodeURIComponent(pair!.slice(COOKIE.length + 1)),
    attributes: Object.fromEntries(rest.map((a) => [a.split('=')[0]!.toLowerCase(), a.split('=')[1] ?? ''])),
  };
}

/** 6.2: clearing sends `Max-Age=0` with the same other attributes. */
export function expectCleared(res: Response): void {
  const cookie = refreshCookie(res);
  expect(cookie?.attributes).toMatchObject({ 'max-age': '0', path: `${AUTH}/refresh`, httponly: '', secure: '', samesite: 'Strict' });
}

export interface Session {
  readonly res: Response;
  readonly accessToken: string;
  readonly cookie: string;
}

export interface Gate extends IdentityApp {
  post(path: string, body?: unknown, sent?: Sent): Test;
  get(path: string, sent?: Sent): Test;
  /** The app's code of the fixture secret, or of another, for the clock's step. */
  code(secret?: Buffer): string;
  wrong(secret?: Buffer): string;
  login(email: string, password?: string): Test;
  /** The first step of a CEO's or project manager's sign-in: the challenge. */
  challenge(user: SeededUser, password?: string): Promise<string>;
  /** Both steps of a CEO or project manager (the app) or a worker (the e-mailed code). Moves the clock a step on. */
  signIn(user: SeededUser, password?: string, secret?: Buffer): Promise<Session>;
  refresh(cookie: string, sent?: Sent): Test;
  me(accessToken: string): Test;
}

export function sessionOf(res: Response): Session {
  expect([res.status, res.body?.error]).toEqual([200, undefined]);
  return { res, accessToken: res.body.data.accessToken as string, cookie: refreshCookie(res)!.value };
}

export function client(built: IdentityApp): Gate {
  const app: Express = built.app;
  const dress = (test: Test, sent: Sent, originByDefault: boolean): Test => {
    const origin = sent.origin === undefined ? (originByDefault ? TEST_APP_ORIGIN : null) : sent.origin;
    if (origin !== null) test.set('Origin', origin);
    if (sent.cookie !== undefined) test.set('Cookie', `${COOKIE}=${sent.cookie}`);
    if (sent.cookieHeader !== undefined) test.set('Cookie', sent.cookieHeader);
    if (sent.token !== undefined) test.set('Authorization', `Bearer ${sent.token}`);
    return test;
  };
  const gate: Gate = {
    ...built,
    post(path, body, sent = {}) {
      const test = dress(request(app).post(`${AUTH}${path}`), sent, true);
      return body === undefined ? test : test.send(body as object);
    },
    get(path, sent = {}) {
      return dress(request(app).get(`${AUTH}${path}`), sent, false);
    },
    code: (secret = fixtureTotpSecret()) => totpCode(secret, totpStep(built.clock.now())),
    wrong: (secret = fixtureTotpSecret()) => wrongCode(secret, built.clock.now()),
    login: (email, password = FIXTURE_PASSWORD) => gate.post('/login', { email, password }),
    async challenge(user, password) {
      const res = await gate.login(user.email, password);
      expect([res.status, res.body?.data?.next]).toEqual([200, user.role === 'worker' ? 'email_code' : 'code']);
      return res.body.data.challenge as string;
    },
    async signIn(user, password, secret) {
      const challenge = await gate.challenge(user, password);
      const code = user.role === 'worker' ? built.email.signInCode(user.email) : gate.code(secret);
      const session = sessionOf(await gate.post('/login/code', { challenge, code }));
      built.clock.advanceSteps();
      return session;
    },
    refresh: (cookie, sent = {}) => gate.post('/refresh', undefined, { cookie, ...sent }),
    me: (accessToken) => gate.get('/me', { token: accessToken }),
  };
  return gate;
}

export const gateApp = async (h: Harness, options: IdentityAppOptions = {}): Promise<Gate> => client(await identityApp(h, options));

import { randomUUID } from "node:crypto";
import { RefusedError } from "../domain/errors";
import { EVENT_TYPES } from "../domain/catalogue";
import { EmailAddress } from "../domain/email-address";
import { countLinkRequest } from "../domain/link-limits";
import { Password } from "../domain/password";
import { challengeMethodFor, signInNextStep } from "../domain/second-factor";
import { ATTEMPT_BLOCK_MS } from "../domain/attempt-throttle";
import type { SecretToken } from "../domain/secret-token";
import type { DoctrineRole } from "../domain/user";
import { asVerifiedUser, newToken, sha256, type ApiRequest, type IdentityDependencies } from "./context";
import { dropBody, fieldsOf, signInFields } from "./inputs";
import { codeNotSent, makeCodeChallenge, sendCode, type CodeRefused, type CodeToSend } from "./sign-in-code";

// UC2-01, the password step (§4.5). No session, cookie or audit entry comes from it.

export type SignInAnswer =
  | { readonly next: "code" | "email_code"; readonly challenge: SecretToken }
  | { readonly next: "set_up_by_email" };

/** Compared in place of a password that cannot match, so that it takes as long (§4.5). */
const NO_PASSWORD = "no password can match";

const refused = () => new RefusedError("INVALID_CREDENTIALS");
const blocked = () =>
  new RefusedError("TOO_MANY_ATTEMPTS", { retryAfterSeconds: ATTEMPT_BLOCK_MS / 1000 });

interface Matched {
  readonly companyId: string;
  readonly userId: string;
  readonly role: DoctrineRole;
  readonly hash: string;
  readonly window: string;
}

/** Steps 1 to 4: in the password turn, the count, the read and the comparison, and nothing else. */
async function comparePassword(
  deps: IdentityDependencies,
  req: ApiRequest,
  email: EmailAddress,
  addressHash: Buffer,
  password: Password | null,
): Promise<Matched | RefusedError> {
  return deps.auth.passwords.withTurn(req, async (turn) => {
    const { counted, account } = await deps.auth.runWithoutCompany(async (tx) => {
      const counted = await deps.attempts.countSignIn(tx, addressHash);
      return { counted, account: counted.allowed ? await deps.users.findAccountByEmail(tx, email) : null };
    });
    if (!counted.allowed) return blocked();
    if (counted.newlyBlocked) deps.logger.warn("sign_in_blocked");

    // With no account, the same read for a company that does not exist.
    const companyId = account?.companyId ?? randomUUID();
    const userId = account?.userId ?? randomUUID();
    const facts = await deps.run(deps.auth.systemContext(req, companyId), (uow) =>
      deps.users.readSignInFacts(uow, userId),
    );
    const hash = facts?.status === "active" ? (facts.passwordHash?.reveal() ?? null) : null;
    const matched = await turn.compare(password?.reveal() ?? NO_PASSWORD, password === null ? null : hash);
    if (!matched || account === null || facts === null || hash === null) return refused();
    return { companyId, userId, role: facts.role, hash, window: counted.window };
  });
}

export async function signIn(
  deps: IdentityDependencies,
  req: ApiRequest,
  body: unknown,
): Promise<SignInAnswer> {
  const input = fieldsOf(signInFields, body);
  const email = new EmailAddress(input.email);
  const addressHash = sha256(email.value);
  // Over 72 bytes it can match nothing (§4.5): counted and compared all the same.
  const password = Password.forCheck(input.password);
  dropBody(req);
  const matched = await comparePassword(deps, req, email, addressHash, password);
  if (matched instanceof RefusedError) throw matched;
  const { companyId, userId, role, hash, window } = matched;

  type Outcome =
    | RefusedError
    | CodeRefused
    | SignInAnswer
    | { readonly send: CodeToSend }
    | { readonly next: "set_up_by_email"; readonly linkLimited: true };
  const outcome = await asVerifiedUser<Outcome>(deps, req, { companyId, userId, role }, async (uow, facts) => {
    // The attempt stays counted for these two.
    if (facts === null || facts.status !== "active" || facts.passwordHash?.reveal() !== hash) return refused();
    const { status } = await deps.tenant(uow);
    if (status !== "active") return new RefusedError(`TENANT_${status === "suspended" ? "SUSPENDED" : "TERMINATED"}`);

    const takeBack = () => deps.attempts.takeBackSignIn(uow.tx, addressHash, window);
    const step = signInNextStep(facts.role, facts.confirmedAt !== null);
    if (step === "email_code") {
      // The count goes back first (the sign_in row comes before the credential row), refusal or not.
      await takeBack();
      const made = await makeCodeChallenge(deps, uow, userId, null);
      return "refused" in made ? made : { send: made };
    }
    const now = await deps.users.readNow(uow);
    if (step === "code") {
      const { token, hash: tokenHash } = newToken(companyId);
      await deps.twoFactor.insertChallenge(uow, {
        challengeId: randomUUID(),
        userId,
        tokenHash,
        method: challengeMethodFor(facts.role),
        passwordCheckedAt: now,
        code: null,
      });
      await takeBack();
      return { next: "code", challenge: token };
    }
    await takeBack();
    const counter = await deps.attempts.lockLinkCounter(uow.tx, addressHash, "two_factor", now);
    const request = countLinkRequest(counter, now);
    if (!request.allowed) return { next: "set_up_by_email", linkLimited: true };
    await deps.attempts.saveLinkCounter(uow.tx, addressHash, "two_factor", request.counter);
    await uow.events.record({
      eventType: EVENT_TYPES.passwordLinkRequested,
      sourceObjectType: "User",
      sourceObjectId: userId,
      payload: { userId, purpose: "two_factor" },
    });
    return { next: "set_up_by_email" };
  });

  if (outcome instanceof RefusedError) throw outcome;
  if ("refused" in outcome) {
    codeNotSent(deps, companyId, userId, outcome.reason);
    throw outcome.refused;
  }
  if ("linkLimited" in outcome) {
    deps.limitedLog("link_limit_reached");
    return { next: outcome.next };
  }
  if (!("send" in outcome)) return outcome;
  const { send } = outcome;
  return sendCode(deps, req, send, async () => ({ next: "email_code", challenge: send.token }) as const);
}

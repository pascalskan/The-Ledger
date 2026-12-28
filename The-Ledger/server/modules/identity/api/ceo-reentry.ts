import type { ExecutionContext } from "../../../platform";
import type { IdentityDependencies } from "../application/context";
import { activeCeo, ceoOf } from "../application/ceo";
import { confirmProof, proveAgain, type Proof } from "../application/password-again";
import type { CeoReentry, PreparedReentry, ReentryProof } from "../application/ports";
import { dropBody } from "../application/inputs";
import { toHttpError } from "./errors";

// The port `identity.ceoReentry` (Phase 5 §4.15): §4.12's password and code check for another
// module's use case. Here and not in application/, which may not import the HTTP mapping: the
// domain's refusals would reach the other module's route as a 500.

/** `confirm` raises no refusal that carries `Retry-After`, and has no response to set it on. */
const NO_HEADERS = { setHeader: () => undefined } as unknown as Parameters<typeof toHttpError>[1];

/**
 * `dependencies` is called by each method and never while the binding is created (§4.15, "at call
 * time"): it answers what the build of Identity's router made. So the binding must declare no
 * `uses`: the platform would give it a `deps` of its own, for which that lookup misses, and
 * building new dependencies then calls `ports.find` on closed ports, which throws.
 */
export function createCeoReentry(dependencies: () => IdentityDependencies): CeoReentry {
  /** What each proof handed out stands for. The hash never leaves this module. */
  const proofs = new WeakMap<ReentryProof, { readonly context: ExecutionContext; readonly proof: Proof }>();

  return {
    async prepare(uow) {
      const deps = dependencies();
      const { context } = uow;
      const { userId } = ceoOf(context);
      const facts = activeCeo(await deps.users.readSignInFacts(uow, userId));
      return Object.freeze<PreparedReentry>({
        async compare(req, { currentPassword, code }) {
          // Early refusals leave the queue unjoined, and the caller has its copies either way.
          dropBody(req);
          try {
            // Only these two are passed on: nothing else a caller put in can reach the check.
            const proof = await proveAgain(deps, req, context, { userId, facts }, { currentPassword, code }, {
              held: true,
              recovery: false,
            });
            const handle: ReentryProof = Object.freeze({});
            proofs.set(handle, { context, proof });
            return handle;
          } catch (error) {
            // `withTurn` has refused a request without its response before any refusal sets a header.
            throw toHttpError(error, req.res!);
          }
        },
      });
    },

    async confirm(uow, handle) {
      const deps = dependencies();
      const { userId } = ceoOf(uow.context);
      const held = proofs.get(handle);
      // A fault of the calling module, not an answer for its user. A request has one context and
      // its user one identity, so a proof kept for a later request, or another user's, is refused.
      if (held === undefined || held.context !== uow.context) {
        throw new Error("identity.ceoReentry: this is not a proof made in this request");
      }
      const facts = activeCeo(await deps.users.readSignInFacts(uow, userId));
      try {
        await confirmProof(deps, uow, held.proof, facts, { held: true });
      } catch (error) {
        throw toHttpError(error, NO_HEADERS);
      }
    },
  };
}

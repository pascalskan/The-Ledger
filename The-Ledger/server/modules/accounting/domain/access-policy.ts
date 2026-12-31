// Who may do what in accounting (Phase 6 specification §4.9; D-43, D-53): the one place. No route, use
// case, repository, trigger or constraint names a role. Each act is its own named rule.

export type ActorRole = "ceo" | "pm" | "worker";

/** Managers, workers, clients and any other role are on no list: they reach nothing here. */
const WHO = {
  readAccounting: ["ceo"],
  changeSettings: ["ceo"],
  switchProvider: ["ceo"],
  /** Asking to send, withdrawing a request and retrying. */
  sendRecords: ["ceo"],
  recordHeld: ["ceo"],
  /** "Do not send" and its undoing. */
  excludeRecords: ["ceo"],
} as const satisfies Record<string, readonly ActorRole[]>;

export type Act = keyof typeof WHO;

export const rolesFor = (act: Act): readonly ActorRole[] => WHO[act];

export const may = (role: string, act: Act): boolean => (WHO[act] as readonly string[]).includes(role);

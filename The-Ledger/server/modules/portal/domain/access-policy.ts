// What the client portal lets whom do (Phase 6a spec §4; D-43): the one place. No route, use case,
// repository, trigger or constraint names a role. Visible statuses and request steps join it when
// the jobs that read them are built.

export type ActorRole = "ceo" | "pm" | "worker";

/** Managers, workers, clients and any other role are on no list: they reach nothing here. */
const WHO = {
  /** UC6a-01 to UC6a-05, the reads included. */
  manageAccounts: ["ceo"],
} as const satisfies Record<string, readonly ActorRole[]>;

export type Act = keyof typeof WHO;

export const rolesFor = (act: Act): readonly ActorRole[] => WHO[act];

export const may = (role: string, act: Act): boolean => (WHO[act] as readonly string[]).includes(role);

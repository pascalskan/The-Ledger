/** Names by id, for the reads of another module (Phase 5 spec §4.12). */
export interface Named {
  readonly id: string;
  readonly name: string;
}

export interface NameReads<U> {
  stockItems(uow: U, ids: readonly string[]): Promise<readonly Named[]>;
  assets(uow: U, ids: readonly string[]): Promise<readonly Named[]>;
  locations(uow: U, ids: readonly string[]): Promise<readonly Named[]>;
}

import { PROVIDERS, type AccountingAdapter, type Availability, type Provider } from "../domain/providers";

// Which providers there are (§4.2). The four real ones have no network code: none is available. The
// simulated one is there only with the factory's option AND a database whose name ends in `_test`.

export interface ListedProvider {
  readonly provider: Provider;
  readonly availability: Availability;
  readonly canUpdate: boolean;
  readonly canVoid: boolean;
  readonly simulated: boolean;
}

export const isTestDatabaseName = (name: string): boolean => name.endsWith("_test");

const notAvailable = (provider: Provider): ListedProvider => ({
  provider,
  availability: "not_available",
  canUpdate: false,
  canVoid: false,
  simulated: false,
});

export function providerList(
  simulated: AccountingAdapter | undefined,
  databaseName: string,
): readonly ListedProvider[] {
  const real = PROVIDERS.filter((provider) => provider !== "simulated").map(notAvailable);
  if (simulated === undefined || !isTestDatabaseName(databaseName)) return real;
  const { availability, canUpdate, canVoid } = simulated;
  return [...real, { provider: "simulated", availability, canUpdate, canVoid, simulated: true }];
}

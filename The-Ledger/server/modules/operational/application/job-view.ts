import type { UnitOfWork } from "../../../platform";
import type { JobStatus } from "../domain/job";
import type { JobViewRecord } from "../domain/job-records";
import type { AddressFields } from "../domain/site";
import type { OperationalDependencies } from "./context";
import { personRefs, type PersonRef } from "./people";

// The `Job` view (§6.3), a CEO's and a PM's alike: it holds no rate and no payment terms.

export interface JobView {
  readonly jobId: string;
  readonly title: string;
  readonly description: string | null;
  readonly status: JobStatus;
  readonly scheduledDate: string;
  readonly scheduledEndDate: string | null;
  readonly clientId: string;
  readonly clientName: string;
  readonly siteId: string;
  readonly siteName: string;
  readonly siteAddress: AddressFields;
  readonly assignedPm: PersonRef;
  readonly completedAt: Date | null;
  readonly closedAt: Date | null;
  readonly closedBy: PersonRef | null;
  readonly closureNotes: string | null;
  readonly cancelledAt: Date | null;
  readonly cancellationReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export async function jobViews(
  deps: OperationalDependencies,
  uow: UnitOfWork,
  jobs: readonly JobViewRecord[],
): Promise<JobView[]> {
  const person = await personRefs(
    deps.users,
    uow,
    jobs.flatMap((job) => [job.assignedPmId, job.closedBy]),
  );
  return jobs.map((job) => ({
    jobId: job.jobId,
    title: job.title,
    description: job.description,
    status: job.status,
    scheduledDate: job.scheduledDate,
    scheduledEndDate: job.scheduledEndDate,
    clientId: job.clientId,
    clientName: job.clientName,
    siteId: job.siteId,
    siteName: job.siteName,
    siteAddress: job.siteAddress,
    assignedPm: person(job.assignedPmId),
    completedAt: job.completedAt,
    closedAt: job.closedAt,
    closedBy: job.closedBy === null ? null : person(job.closedBy),
    closureNotes: job.closureNotes,
    cancelledAt: job.cancelledAt,
    cancellationReason: job.cancellationReason,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  }));
}

export const jobView = async (deps: OperationalDependencies, uow: UnitOfWork, job: JobViewRecord) =>
  (await jobViews(deps, uow, [job]))[0]!;

import { z } from "zod";
import type { JobItemDate, JobItemKind } from "../domain/job-items";

// The bodies of milestones and deliverables (§6.1), under the rules at the head of `inputs.ts`. Each
// list names its own id and dates; both are read into one shape.

const text = z.string();
const optionalText = text.nullish();
const common = { title: text, description: optionalText, status: text };
const change = { title: text.optional(), description: optionalText, status: text.optional() };

type SentDates<K extends JobItemKind> = Readonly<Partial<Record<JobItemDate<K>, string | null | undefined>>>;

export interface NewItemBody<K extends JobItemKind> {
  readonly itemId: string;
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly status: string;
  readonly dates: SentDates<K>;
}

export interface ItemChangeBody<K extends JobItemKind> {
  readonly title?: string | undefined;
  readonly description?: string | null | undefined;
  readonly status?: string | undefined;
  readonly dates: SentDates<K>;
}

type Body<T> = z.ZodType<T, z.ZodTypeDef, unknown>;

export const JOB_ITEM_BODIES: {
  readonly [K in JobItemKind]: { readonly create: Body<NewItemBody<K>>; readonly update: Body<ItemChangeBody<K>> };
} = {
  milestone: {
    create: z
      .strictObject({ milestoneId: text, ...common, targetDate: optionalText, completedDate: optionalText })
      .transform(({ milestoneId, targetDate, completedDate, ...rest }) => ({
        ...rest,
        itemId: milestoneId,
        dates: { targetDate, completedDate },
      })),
    update: z
      .strictObject({ ...change, targetDate: optionalText, completedDate: optionalText })
      .transform(({ targetDate, completedDate, ...rest }) => ({ ...rest, dates: { targetDate, completedDate } })),
  },
  deliverable: {
    create: z
      .strictObject({ deliverableId: text, ...common, issuedDate: optionalText })
      .transform(({ deliverableId, issuedDate, ...rest }) => ({
        ...rest,
        itemId: deliverableId,
        dates: { issuedDate },
      })),
    update: z
      .strictObject({ ...change, issuedDate: optionalText })
      .transform(({ issuedDate, ...rest }) => ({ ...rest, dates: { issuedDate } })),
  },
};

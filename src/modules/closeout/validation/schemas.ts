import { z } from 'zod';

const emptyToNull = (value: unknown) => {
  if (value === '' || value === null || value === undefined) return null;
  return value;
};

const reasonSchema = z.preprocess(
  emptyToNull,
  z.string().trim().min(1, 'validation.reasonRequired').max(2000),
);

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.invalidDate');

const optionalIsoDate = z.preprocess(
  emptyToNull,
  isoDateSchema.nullable().optional(),
);

const optionalNotes = z.preprocess(
  emptyToNull,
  z.string().trim().max(5000).nullable().optional(),
);

export const closeProjectSchema = z.object({
  projectId: z.string().uuid(),
  reason: reasonSchema,
  executionEndDate: isoDateSchema,
  handoverDate: optionalIsoDate,
  notes: optionalNotes,
});
export type CloseProjectInput = z.input<typeof closeProjectSchema>;

export const handoverProjectSchema = z.object({
  projectId: z.string().uuid(),
  handoverDate: isoDateSchema,
});
export type HandoverProjectInput = z.input<typeof handoverProjectSchema>;

export const financialCloseProjectSchema = z.object({
  projectId: z.string().uuid(),
  closedOn: isoDateSchema,
  notes: optionalNotes,
  confirmReplace: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .optional()
    .transform((value) => value === true || value === 'true'),
});
export type FinancialCloseProjectInput = z.input<typeof financialCloseProjectSchema>;

export const correctCloseoutDatesSchema = z.object({
  projectId: z.string().uuid(),
  executionEndDate: optionalIsoDate,
  handoverDate: optionalIsoDate,
  notes: optionalNotes,
});
export type CorrectCloseoutDatesInput = z.input<typeof correctCloseoutDatesSchema>;

export const reopenProjectSchema = z.object({
  projectId: z.string().uuid(),
  reason: reasonSchema,
  reopenDate: isoDateSchema,
});
export type ReopenProjectInput = z.input<typeof reopenProjectSchema>;

export const markCloseoutReadySchema = z.object({
  projectId: z.string().uuid(),
});
export type MarkCloseoutReadyInput = z.input<typeof markCloseoutReadySchema>;

export const startCloseoutSchema = z.object({
  projectId: z.string().uuid(),
});
export type StartCloseoutInput = z.input<typeof startCloseoutSchema>;

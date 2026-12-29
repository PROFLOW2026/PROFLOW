import { z } from 'zod';
import { isBusinessDate } from '@/shared/dates';
import { MONTHLY_ALLOCATION_METHODS } from '../domain/monthly-cost-gates';
import {
  ATTENDANCE_DAY_STATUSES,
  ATTENDANCE_EVENT_SOURCES,
  ATTENDANCE_EVENT_TYPES,
} from '../domain/attendance';
import { EMPLOYEE_STATUSES, RATE_UNITS, TIME_APPROVAL_STATUSES, TIME_ENTRY_KINDS, TIME_ENTRY_STATUSES } from '../domain/types';

const businessDateSchema = z
  .string()
  .trim()
  .refine(isBusinessDate, { message: 'validation.invalidDate' });

const moneyAmountSchema = z
  .string()
  .trim()
  .min(1)
  .regex(/^[+]?\d+(\.\d+)?$/, { message: 'validation.invalidAmount' });

const hoursSchema = z
  .string()
  .trim()
  .min(1)
  .regex(/^[+]?\d+(\.\d+)?$/, { message: 'validation.invalidHours' })
  .refine((value) => Number(value) > 0, { message: 'validation.hoursMustBePositive' });

const percentSchema = z
  .string()
  .trim()
  .regex(/^[+]?\d+(\.\d+)?$/, { message: 'validation.invalidPercent' })
  .optional()
  .nullable();

const laborComponentSchema = z
  .object({
    key: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(128),
    basis: z.enum(['amount', 'percent']),
    amount: moneyAmountSchema.optional().nullable(),
    percent: percentSchema,
    currency: z.string().trim().length(3).optional().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.basis === 'amount' && !value.amount) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'validation.amountRequired' });
    }
    if (value.basis === 'percent' && !value.percent) {
      ctx.addIssue({ code: 'custom', path: ['percent'], message: 'validation.percentRequired' });
    }
  });

export const createEmployeeSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    rateUnit: z.enum(RATE_UNITS).default('monthly'),
    baseRate: z.preprocess(
      (value) => (value === '' || value === null || value === undefined ? undefined : value),
      moneyAmountSchema.optional(),
    ),
    currency: z.string().trim().length(3).optional(),
    burdenPercent: percentSchema,
    /** Employment start date — authoritative for initial salary effective date. */
    hireDate: businessDateSchema.optional().nullable(),
    endDate: businessDateSchema.optional().nullable(),
    /** Legacy/hidden; ignored when hireDate is present. */
    validFrom: businessDateSchema.optional(),
    status: z.enum(EMPLOYEE_STATUSES).optional(),
    userId: z.preprocess(
      (value) => (value === '' ? null : value),
      z.string().uuid().nullable().optional(),
    ),
    employeeNumber: z.string().trim().max(64).optional().nullable(),
    jobTitle: z.string().trim().max(200).optional().nullable(),
    email: z.string().trim().email().optional().nullable().or(z.literal('')),
    phone: z.string().trim().max(64).optional().nullable(),
    notes: z.string().trim().max(4000).optional().nullable(),
    standardHoursPerDay: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,4})?$/)
      .optional()
      .nullable()
      .or(z.literal('')),
    /** MONTHLY only — null inherits org default. */
    workingDaysPerMonth: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,4})?$/)
      .optional()
      .nullable()
      .or(z.literal('')),
    components: z.array(laborComponentSchema).optional(),
    compensationClass: z.enum(['standard', 'owner_manager']).optional(),
    defaultLaborAllocationIntent: z
      .enum(['project_allocate', 'auto_pool', 'company_only'])
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.hireDate && value.endDate && value.endDate < value.hireDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'validation.employmentEndBeforeStart',
      });
    }
  });

export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;

export const updateEmployeeSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    status: z.enum(EMPLOYEE_STATUSES).optional(),
    compensationClass: z.enum(['standard', 'owner_manager']).optional(),
    defaultLaborAllocationIntent: z
      .enum(['project_allocate', 'auto_pool', 'company_only'])
      .optional(),
    userId: z.preprocess(
      (value) => (value === '' ? null : value),
      z.string().uuid().nullable().optional(),
    ),
    employeeNumber: z.string().trim().max(64).optional().nullable(),
    jobTitle: z.string().trim().max(200).optional().nullable(),
    email: z.string().trim().email().optional().nullable().or(z.literal('')),
    phone: z.string().trim().max(64).optional().nullable(),
    notes: z.string().trim().max(4000).optional().nullable(),
    hireDate: businessDateSchema.optional().nullable(),
    endDate: businessDateSchema.optional().nullable(),
    standardHoursPerDay: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,4})?$/)
      .optional()
      .nullable()
      .or(z.literal('')),
  })
  .superRefine((value, ctx) => {
    if (value.hireDate && value.endDate && value.endDate < value.hireDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'validation.employmentEndBeforeStart',
      });
    }
  });

export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;

export const createRateVersionSchema = z.object({
  employeeId: z.string().uuid(),
  validFrom: businessDateSchema,
  validTo: businessDateSchema.optional().nullable(),
  baseRate: moneyAmountSchema,
  rateUnit: z.enum(RATE_UNITS),
  currency: z.string().trim().length(3).optional(),
  burdenPercent: percentSchema,
  notes: z.string().trim().max(2000).optional().nullable(),
  components: z.array(laborComponentSchema).optional(),
  /** MONTHLY only — null/omit inherits org workingDaysPerMonth. */
  workingDaysPerMonth: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,4})?$/)
    .optional()
    .nullable()
    .or(z.literal('')),
});

export type CreateRateVersionInput = z.infer<typeof createRateVersionSchema>;

export const createTimeEntrySchema = z
  .object({
    employeeId: z.string().uuid(),
    workDate: businessDateSchema,
    hours: hoursSchema,
    kind: z.enum(TIME_ENTRY_KINDS).default('project'),
    projectId: z.string().uuid().optional().nullable(),
    workPackageId: z.string().uuid().optional().nullable(),
    phaseId: z.string().uuid().optional().nullable(),
    timeCodeId: z.string().uuid().optional().nullable(),
    taskId: z.string().uuid().optional().nullable(),
    description: z.string().trim().max(2000).optional().nullable(),
    confirmDailyExcess: z.boolean().optional(),
    changeAcknowledged: z.literal(true).optional(),
    /** Owner/admin: create as approved in one step (requires time.approve). */
    approveOnCreate: z.boolean().optional(),
    /** Raw client value — server coerces to a valid UUID via ensureValidClientRequestId. */
    clientRequestId: z.union([z.string(), z.null()]).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'project' && !value.projectId) {
      ctx.addIssue({ code: 'custom', path: ['projectId'], message: 'validation.projectRequired' });
    }
    if (value.kind === 'non_project' && !value.timeCodeId) {
      ctx.addIssue({ code: 'custom', path: ['timeCodeId'], message: 'validation.timeCodeRequired' });
    }
    if (value.taskId && value.kind !== 'project') {
      ctx.addIssue({ code: 'custom', path: ['taskId'], message: 'validation.taskProjectOnly' });
    }
    if (value.taskId && !value.projectId) {
      ctx.addIssue({ code: 'custom', path: ['taskId'], message: 'validation.taskRequiresProject' });
    }
  });

export type CreateTimeEntryInput = z.infer<typeof createTimeEntrySchema>;

const weekdaySchema = z.coerce.number().int().min(0).max(6);

export const createBulkTimeEntriesSchema = z
  .object({
    employeeId: z.string().uuid(),
    fromDate: businessDateSchema,
    toDate: businessDateSchema,
    hours: hoursSchema.optional(),
    weekdays: z.array(weekdaySchema).min(1).max(7).optional(),
    dayHours: z
      .array(
        z.object({
          workDate: businessDateSchema,
          hours: hoursSchema,
        }),
      )
      .max(62)
      .optional(),
    kind: z.enum(TIME_ENTRY_KINDS).default('project'),
    projectId: z.string().uuid().optional().nullable(),
    workPackageId: z.string().uuid().optional().nullable(),
    phaseId: z.string().uuid().optional().nullable(),
    timeCodeId: z.string().uuid().optional().nullable(),
    taskId: z.string().uuid().optional().nullable(),
    description: z.string().trim().max(2000).optional().nullable(),
    confirmDailyExcess: z.boolean().optional(),
    changeAcknowledged: z.literal(true).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.toDate < value.fromDate) {
      ctx.addIssue({ code: 'custom', path: ['toDate'], message: 'validation.endBeforeStart' });
    }
    if (!value.hours && !(value.dayHours && value.dayHours.length > 0)) {
      ctx.addIssue({ code: 'custom', path: ['hours'], message: 'validation.hoursRequired' });
    }
    if (value.kind === 'project' && !value.projectId) {
      ctx.addIssue({ code: 'custom', path: ['projectId'], message: 'validation.projectRequired' });
    }
    if (value.kind === 'non_project' && !value.timeCodeId) {
      ctx.addIssue({ code: 'custom', path: ['timeCodeId'], message: 'validation.timeCodeRequired' });
    }
    if (value.taskId && value.kind !== 'project') {
      ctx.addIssue({ code: 'custom', path: ['taskId'], message: 'validation.taskProjectOnly' });
    }
    if (value.taskId && !value.projectId) {
      ctx.addIssue({ code: 'custom', path: ['taskId'], message: 'validation.taskRequiresProject' });
    }
  });

export type CreateBulkTimeEntriesInput = z.infer<typeof createBulkTimeEntriesSchema>;

export const correctTimeEntrySchema = createTimeEntrySchema.and(
  z.object({
    correctsEntryId: z.string().uuid(),
    changeAcknowledged: z.literal(true),
  }),
);

export type CorrectTimeEntryInput = z.infer<typeof correctTimeEntrySchema>;

export const timeEntryFiltersSchema = z.object({
  employeeId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  fromDate: businessDateSchema.optional(),
  toDate: businessDateSchema.optional(),
  kind: z.enum([...TIME_ENTRY_KINDS, 'all'] as const).optional(),
  status: z.enum([...TIME_ENTRY_STATUSES, 'all'] as const).optional(),
  approvalStatus: z.enum([...TIME_APPROVAL_STATUSES, 'all'] as const).optional(),
  timesheetId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(0).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export type TimeEntryFiltersInput = z.infer<typeof timeEntryFiltersSchema>;

export const submitTimesheetSchema = z.object({
  employeeId: z.string().uuid(),
  periodStart: businessDateSchema.optional(),
  workDate: businessDateSchema.optional(),
  entryIds: z.array(z.string().uuid()).min(1).max(200).optional(),
});

export type SubmitTimesheetInput = z.infer<typeof submitTimesheetSchema>;

export const submitTimeEntriesSchema = z.object({
  entryIds: z.array(z.string().uuid()).min(1).max(200),
});

export type SubmitTimeEntriesInput = z.infer<typeof submitTimeEntriesSchema>;

export const returnTimesheetSchema = z.object({
  timesheetId: z.string().uuid(),
  managerNote: z.string().trim().min(1).max(2000),
});

export type ReturnTimesheetInput = z.infer<typeof returnTimesheetSchema>;

export const approveTimesheetSchema = z.object({
  timesheetId: z.string().uuid(),
});

export type ApproveTimesheetInput = z.infer<typeof approveTimesheetSchema>;

export const approveTimeEntrySchema = z.object({
  timeEntryId: z.string().uuid(),
});

export type ApproveTimeEntryInput = z.infer<typeof approveTimeEntrySchema>;

export const bulkApproveTimeEntriesSchema = z.object({
  timeEntryIds: z.array(z.string().uuid()).min(1).max(200),
});

export type BulkApproveTimeEntriesInput = z.infer<typeof bulkApproveTimeEntriesSchema>;

export const excessTimeEntryDecisionSchema = z.object({
  timeEntryId: z.string().uuid(),
  managerNote: z.string().trim().max(2000).optional().nullable(),
});

export type ExcessTimeEntryDecisionInput = z.infer<typeof excessTimeEntryDecisionSchema>;

export const deleteDraftTimeEntrySchema = z.object({
  timeEntryId: z.string().uuid(),
});

export type DeleteDraftTimeEntryInput = z.infer<typeof deleteDraftTimeEntrySchema>;

export const updateTimeEntrySchema = z.object({
  timeEntryId: z.string().uuid(),
  hours: hoursSchema.optional(),
  description: z.string().trim().max(2000).optional().nullable(),
});

export type UpdateTimeEntryInput = z.infer<typeof updateTimeEntrySchema>;

export const timesheetFiltersSchema = z.object({
  employeeId: z.string().uuid().optional(),
  /** `pending` = draft + submitted (aligns with pendingHours KPI). */
  status: z.enum([...TIME_APPROVAL_STATUSES, 'all', 'pending'] as const).optional(),
  fromDate: businessDateSchema.optional(),
  toDate: businessDateSchema.optional(),
  limit: z.coerce.number().int().min(0).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export type TimesheetFiltersInput = z.infer<typeof timesheetFiltersSchema>;

export const addProjectTeamMemberSchema = z.object({
  projectId: z.string().uuid(),
  employeeId: z.string().uuid(),
  startDate: businessDateSchema.optional(),
  endDate: businessDateSchema.optional().nullable(),
  role: z.string().trim().max(200).optional().nullable(),
  plannedAllocationPercent: percentSchema,
  notes: z.string().trim().max(2000).optional().nullable(),
});

export type AddProjectTeamMemberInput = z.infer<typeof addProjectTeamMemberSchema>;

export const removeProjectTeamMemberSchema = z.object({
  membershipId: z.string().uuid(),
});

export type RemoveProjectTeamMemberInput = z.infer<typeof removeProjectTeamMemberSchema>;

export const updateProjectTeamAssignmentSchema = z
  .object({
    membershipId: z.string().uuid(),
    startDate: businessDateSchema.optional(),
    endDate: businessDateSchema.optional().nullable(),
    role: z.string().trim().max(200).optional().nullable(),
    plannedAllocationPercent: percentSchema,
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .refine(
    (value) =>
      value.startDate !== undefined ||
      value.endDate !== undefined ||
      value.role !== undefined ||
      value.plannedAllocationPercent !== undefined ||
      value.notes !== undefined,
    { message: 'validation.atLeastOneFieldRequired' },
  );

export type UpdateProjectTeamAssignmentInput = z.infer<typeof updateProjectTeamAssignmentSchema>;

export const cancelProjectTeamAssignmentSchema = z.object({
  membershipId: z.string().uuid(),
});

export type CancelProjectTeamAssignmentInput = z.infer<typeof cancelProjectTeamAssignmentSchema>;

const yearMonthSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'validation.invalidYearMonth' });

const optionalMoneySchema = z
  .string()
  .trim()
  .regex(/^[+]?\d+(\.\d+)?$/, { message: 'validation.invalidAmount' })
  .optional()
  .nullable()
  .or(z.literal(''));

export const monthlyAllocationLineSchema = z.object({
  projectId: z.string().uuid(),
  hours: optionalMoneySchema,
  days: optionalMoneySchema,
  percent: optionalMoneySchema,
  amount: optionalMoneySchema,
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const saveMonthlyEmployerCostDraftSchema = z.object({
  employeeId: z.string().uuid(),
  yearMonth: yearMonthSchema,
  estimatedAmount: optionalMoneySchema,
  actualAmount: optionalMoneySchema,
  notes: z.string().trim().max(4000).optional().nullable(),
  method: z.enum(MONTHLY_ALLOCATION_METHODS).optional(),
  allocationLines: z.array(monthlyAllocationLineSchema).optional(),
  companyOnlyAmount: optionalMoneySchema,
  remainderAllocationIntent: z.enum(['auto_pool', 'company_only']).optional(),
});

export type SaveMonthlyEmployerCostDraftInput = z.infer<typeof saveMonthlyEmployerCostDraftSchema>;

export const applyMonthlyEmployerCostAllocationSchema = z.object({
  employeeId: z.string().uuid(),
  yearMonth: yearMonthSchema,
  /** When omitted, applies the active draft run for the month. */
  runId: z.string().uuid().optional(),
  changeAcknowledged: z.literal(true).optional(),
});

export type ApplyMonthlyEmployerCostAllocationInput = z.infer<
  typeof applyMonthlyEmployerCostAllocationSchema
>;

export const loadMonthlyEmployerCostReviewSchema = z.object({
  employeeId: z.string().uuid(),
  yearMonth: yearMonthSchema.optional(),
});

export type LoadMonthlyEmployerCostReviewInput = z.infer<typeof loadMonthlyEmployerCostReviewSchema>;

const isoDateTimeSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !Number.isNaN(new Date(value).getTime()), { message: 'validation.invalidTimestamp' });

export const clockAttendanceSchema = z.object({
  eventType: z.enum(['clock_in', 'clock_out', 'break_start', 'break_end']),
  employeeId: z.string().uuid().optional(),
  workDate: businessDateSchema.optional(),
  occurredAt: isoDateTimeSchema.optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  source: z.enum(ATTENDANCE_EVENT_SOURCES).optional(),
});

export type ClockAttendanceInput = z.infer<typeof clockAttendanceSchema>;

export const manualAttendanceEventSchema = z.object({
  employeeId: z.string().uuid(),
  workDate: businessDateSchema,
  eventType: z.enum(ATTENDANCE_EVENT_TYPES),
  occurredAt: isoDateTimeSchema,
  notes: z.string().trim().max(2000).optional().nullable(),
  source: z.enum(ATTENDANCE_EVENT_SOURCES).optional(),
});

export type ManualAttendanceEventInput = z.infer<typeof manualAttendanceEventSchema>;

/** Local wall-clock time HH:mm or HH:mm:ss for workday range templates. */
const timeOfDaySchema = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/, 'validation.invalidTimeOfDay');

export const manualAttendanceWorkdayRangeSchema = z
  .object({
    employeeId: z.string().uuid(),
    fromDate: businessDateSchema,
    toDate: businessDateSchema,
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    clockInTime: timeOfDaySchema,
    clockOutTime: timeOfDaySchema,
    notes: z.string().trim().max(2000).optional().nullable(),
    /** When true, void active in/out on existing days and write the template (audit preserved). */
    updateExisting: z.boolean().default(false),
    /**
     * Owner completed the double-confirmation overwrite flow.
     * Required when any selected date already has attendance.
     */
    overwriteConfirmed: z.boolean().default(false),
    /** Closed-month source edit: owner confirmed the warning. */
    changeAcknowledged: z.literal(true).optional(),
    /**
     * Owner work association (optional for costing/project time).
     * `general` = attendance only; `project` = also create project time for the same days.
     */
    workScope: z.enum(['general', 'project']).default('general'),
    projectId: z.string().uuid().optional().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.fromDate > value.toDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['toDate'],
        message: 'validation.endBeforeStart',
      });
    }
    const inNorm = value.clockInTime.length === 5 ? `${value.clockInTime}:00` : value.clockInTime;
    const outNorm = value.clockOutTime.length === 5 ? `${value.clockOutTime}:00` : value.clockOutTime;
    if (outNorm <= inNorm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clockOutTime'],
        message: 'validation.clockOutBeforeClockIn',
      });
    }
    if (value.workScope === 'project' && !value.projectId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['projectId'],
        message: 'validation.projectRequired',
      });
    }
  });

export type ManualAttendanceWorkdayRangeInput = z.infer<typeof manualAttendanceWorkdayRangeSchema>;

export const updateAttendanceDayOvertimeSchema = z.object({
  dayId: z.string().uuid(),
  isOvertime: z.boolean(),
});

export type UpdateAttendanceDayOvertimeInput = z.infer<typeof updateAttendanceDayOvertimeSchema>;

/** Hours between two same-day HH:mm values, as a positive decimal string. */
export function hoursBetweenClockTimes(clockInTime: string, clockOutTime: string): string {
  const toMinutes = (value: string): number => {
    const [hours, minutes] = value.split(':').map(Number);
    return (hours ?? 0) * 60 + (minutes ?? 0);
  };
  const delta = toMinutes(clockOutTime) - toMinutes(clockInTime);
  if (!(delta > 0)) {
    throw new Error('clockOutTime must be after clockInTime');
  }
  const hours = Math.round((delta / 60) * 100) / 100;
  return String(hours);
}

export const voidAttendanceEventSchema = z.object({
  eventId: z.string().uuid(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export type VoidAttendanceEventInput = z.infer<typeof voidAttendanceEventSchema>;

export const replaceAttendanceEventSchema = z.object({
  eventId: z.string().uuid(),
  eventType: z.enum(ATTENDANCE_EVENT_TYPES).optional(),
  occurredAt: isoDateTimeSchema.optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export type ReplaceAttendanceEventInput = z.infer<typeof replaceAttendanceEventSchema>;

export const voidAttendanceDaySchema = z.object({
  dayId: z.string().uuid(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export type VoidAttendanceDayInput = z.infer<typeof voidAttendanceDaySchema>;

// ---------------------------------------------------------------------------
// Attendance Correction Requests (0137)
// ---------------------------------------------------------------------------

export const submitAttendanceCorrectionRequestSchema = z.object({
  /** Employee making the request (self-service: resolved from session; manager: explicit). */
  employeeId: z.string().uuid().optional(),
  workDate: businessDateSchema,
  requestedClockIn: isoDateTimeSchema,
  requestedClockOut: isoDateTimeSchema,
  reason: z.string().trim().min(1).max(2000),
}).refine(
  (value) => new Date(value.requestedClockOut) > new Date(value.requestedClockIn),
  { path: ['requestedClockOut'], message: 'validation.clockOutBeforeClockIn' },
);

export type SubmitAttendanceCorrectionRequestInput = z.infer<
  typeof submitAttendanceCorrectionRequestSchema
>;

export const reviewAttendanceCorrectionRequestSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(['approved', 'rejected']),
  reviewerNote: z.string().trim().max(2000).optional().nullable(),
});

export type ReviewAttendanceCorrectionRequestInput = z.infer<
  typeof reviewAttendanceCorrectionRequestSchema
>;

export const listAttendanceCorrectionRequestsSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'all']).optional(),
  employeeId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export type ListAttendanceCorrectionRequestsInput = z.infer<
  typeof listAttendanceCorrectionRequestsSchema
>;

export const attendanceFiltersSchema = z.object({
  employeeId: z.string().uuid().optional(),
  fromDate: businessDateSchema.optional(),
  toDate: businessDateSchema.optional(),
  status: z.enum([...ATTENDANCE_DAY_STATUSES, 'all', 'active'] as const).optional(),
  limit: z.coerce.number().int().min(0).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export type AttendanceFiltersInput = z.infer<typeof attendanceFiltersSchema>;

export const reviseConfirmedPayrollPaidAtSchema = z.object({
  employeeId: z.string().uuid(),
  yearMonth: yearMonthSchema,
  paidAt: businessDateSchema,
  evidenceNote: z.string().trim().min(1).max(2000),
  changeAcknowledged: z.literal(true),
});

export type ReviseConfirmedPayrollPaidAtInput = z.infer<typeof reviseConfirmedPayrollPaidAtSchema>;

export const reviseConfirmedPayrollAmountSchema = z.object({
  employeeId: z.string().uuid(),
  yearMonth: yearMonthSchema,
  paidAmount: moneyAmountSchema,
  evidenceNote: z.string().trim().min(1).max(2000),
  changeAcknowledged: z.literal(true),
  /** When aligning a paid month to the approved actual employer cost, keep remaining at zero. */
  alignExpectedAmount: z.boolean().optional(),
});

export type ReviseConfirmedPayrollAmountInput = z.infer<typeof reviseConfirmedPayrollAmountSchema>;

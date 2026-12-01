/**
 * Today ("היום") - one grant-aware inbox of actionable items.
 * Framework-free domain types.
 */

export const COMMAND_CENTER_SOURCE_TYPES = [
  'overdue_ar',
  'vendor_bill_due',
  'vendor_bill_approaching',
  'attendance_open',
  'unallocated_employee_cost',
  'unallocated_vendor_bill',
  'project_over_budget',
  'forecast_warning',
  'open_approval',
  'overdue_planning',
  'expiring_compliance',
  'overdue_maintenance',
  'credit_void_issue',
  'month_close_incomplete',
  'boq_measurement_awaiting_approval',
  'boq_progress_ready_to_bill',
  'boq_vs_contract_mismatch',
  'ocr_needs_review',
  'ocr_failed',
  'punch_open',
  'safety_open',
  'inspection_open',
  'recurring_draft_issue',
  'timesheet_missing',
  'closeout_blockers',
  'warranty_expiring',
  'cash_flow_risk',
  'automation_followup',
  'communication_failed',
  'billing_plan_cycle_draft',
  'billing_plan_milestone_due',
  'billing_plan_retention_release_due',
  'missing_attendance_today',
  'expense_due_today',
  'expense_due_soon',
  'expense_overdue',
  'expense_pending_review',
  'expense_needs_allocation',
  'expense_needs_classification',
  'payroll_due_today',
  'payroll_due_soon',
  'payroll_overdue',
  'payroll_pending_review',
  'monthly_workforce_report_ready',
  // ── Universal Work Management ───────────────────────────────────────────────
  'task_overdue',
  'task_due_today',
  'task_blocked_waiting',
  'task_approval_requested',
  'task_unassigned',
  'milestone_approaching',
  'project_stale',
  'recurring_task_generated',
  'project_decision_recent',
  'storage_attention',
  'statutory_attention',
  // ── Developer / GC (collectors behind ports, data/collect-dg.ts) ────────────
  'dg_claim_awaiting_review',
  'dg_coordination_blocked',
  'dg_acknowledgement_overdue',
  'dg_critical_task_overdue',
  'dg_defect_awaiting_verification',
  'dg_rfi_overdue',
  'dg_compliance_expiring',
  'dg_submittal_pending',
  'dg_payment_eligibility_blocked',
] as const;

export type CommandCenterSourceType = (typeof COMMAND_CENTER_SOURCE_TYPES)[number];

export const DG_SOURCE_TYPES = [
  'dg_claim_awaiting_review',
  'dg_coordination_blocked',
  'dg_acknowledgement_overdue',
  'dg_critical_task_overdue',
  'dg_defect_awaiting_verification',
  'dg_rfi_overdue',
  'dg_compliance_expiring',
  'dg_submittal_pending',
  'dg_payment_eligibility_blocked',
] as const satisfies readonly CommandCenterSourceType[];
export type DgSourceType = (typeof DG_SOURCE_TYPES)[number];

export const COMMAND_CENTER_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type CommandCenterSeverity = (typeof COMMAND_CENTER_SEVERITIES)[number];

export const COMMAND_CENTER_ITEM_STATES = ['active', 'handled', 'dismissed', 'snoozed'] as const;
export type CommandCenterItemState = (typeof COMMAND_CENTER_ITEM_STATES)[number];

/** Money / AR / AP / allocation truth - never dismiss or mark handled. */
export const FINANCIAL_SOURCE_TYPES = [
  'overdue_ar',
  'vendor_bill_due',
  'vendor_bill_approaching',
  'unallocated_employee_cost',
  'unallocated_vendor_bill',
  'project_over_budget',
  'forecast_warning',
  'credit_void_issue',
  'cash_flow_risk',
  'billing_plan_cycle_draft',
  'billing_plan_retention_release_due',
  'expense_due_today',
  'expense_due_soon',
  'expense_overdue',
  'expense_pending_review',
  'expense_needs_allocation',
  'expense_needs_classification',
  'payroll_due_today',
  'payroll_due_soon',
  'payroll_overdue',
  'payroll_pending_review',
  'dg_claim_awaiting_review',
  'dg_payment_eligibility_blocked',
] as const satisfies readonly CommandCenterSourceType[];

/** Owner payment confirmation items grouped under Today pending-payments section. */
export const PAYMENT_PENDING_SOURCE_TYPES = [
  'expense_pending_review',
  'expense_due_soon',
  'expense_due_today',
  'expense_overdue',
  'payroll_pending_review',
  'payroll_due_soon',
  'payroll_due_today',
  'payroll_overdue',
] as const satisfies readonly CommandCenterSourceType[];

export function isPaymentPendingSourceType(
  sourceType: CommandCenterSourceType,
): sourceType is (typeof PAYMENT_PENDING_SOURCE_TYPES)[number] {
  return (PAYMENT_PENDING_SOURCE_TYPES as readonly string[]).includes(sourceType);
}

export const EXPENSE_PAYMENT_SOURCE_TYPES = [
  'expense_pending_review',
  'expense_due_soon',
  'expense_due_today',
  'expense_overdue',
] as const satisfies readonly CommandCenterSourceType[];

export const PAYROLL_PAYMENT_SOURCE_TYPES = [
  'payroll_pending_review',
  'payroll_due_soon',
  'payroll_due_today',
  'payroll_overdue',
] as const satisfies readonly CommandCenterSourceType[];

/** Universal Work Management task / project source types. */
export const TASK_SOURCE_TYPES = [
  'task_overdue',
  'task_due_today',
  'task_blocked_waiting',
  'task_approval_requested',
  'task_unassigned',
  'milestone_approaching',
  'project_stale',
  'recurring_task_generated',
] as const satisfies readonly CommandCenterSourceType[];

export type TaskSourceType = (typeof TASK_SOURCE_TYPES)[number];

export function isTaskSourceType(sourceType: string): sourceType is TaskSourceType {
  return (TASK_SOURCE_TYPES as readonly string[]).includes(sourceType);
}

export type FinancialSourceType = (typeof FINANCIAL_SOURCE_TYPES)[number];

export function isFinancialSourceType(sourceType: string): sourceType is FinancialSourceType {
  return (FINANCIAL_SOURCE_TYPES as readonly string[]).includes(sourceType);
}

export interface CommandCenterItem {
  readonly itemKey: string;
  readonly sourceType: CommandCenterSourceType;
  readonly sourceId: string;
  /** WHAT - short title of the action needed. */
  readonly what: string;
  /** WHY - why this matters now. */
  readonly why: string;
  /** WHERE - human location (project, vendor, employee, …). */
  readonly where: string;
  /** Primary navigation href (locale-stripped app path). */
  readonly href: string;
  readonly severity: CommandCenterSeverity;
  /** Higher = more urgent within the same severity. */
  readonly rankScore: number;
  readonly isFinancial: boolean;
  readonly allowHandle: boolean;
  readonly allowSnooze: boolean;
  /** When set, Today shows "אשר ששולם" for manual payment confirmation. */
  readonly confirmPaid?: 'expense' | 'payroll';
  readonly meta?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface CommandCenterItemStateRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly itemKey: string;
  readonly sourceType: string;
  readonly sourceId: string;
  readonly state: CommandCenterItemState;
  readonly snoozedUntil: Date | null;
  readonly note: string | null;
  readonly updatedByUserId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CommandCenterInbox {
  readonly items: readonly CommandCenterItem[];
  readonly totalActive: number;
  readonly hiddenByState: number;
  /** True when at least one collector failed; remaining items are still valid. */
  readonly collectionDegraded?: boolean;
}

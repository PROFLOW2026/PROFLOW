import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Canonical status vocabularies. Values are the English canonical keys from the
 * product docs; Hebrew labels live in the locale catalogs, never in the database.
 */

export const membershipStatusEnum = pgEnum('membership_status', ['active', 'invited', 'suspended']);

export const invitationStatusEnum = pgEnum('invitation_status', [
  'pending',
  'accepted',
  'revoked',
  'expired',
]);

/** Doc 59 §3 — project statuses (U4). */
export const projectStatusEnum = pgEnum('project_status', [
  'draft',
  'active',
  'on_hold',
  'completed',
  'cancelled',
  'archived',
]);

export const clientStatusEnum = pgEnum('client_status', ['active', 'inactive']);

export const contractStatusEnum = pgEnum('contract_status', ['draft', 'active', 'closed', 'cancelled']);

/**
 * Doc 59 §3 (U7). `Sent` is deliberately absent: sending is an event recorded
 * on `sent_at`, not a lifecycle status.
 */
export const changeStatusEnum = pgEnum('change_status', [
  'draft',
  'awaiting_approval',
  'approved',
  'rejected',
  'cancelled',
]);

export const changeDirectionEnum = pgEnum('change_direction', ['addition', 'reduction']);

export const quoteVersionStatusEnum = pgEnum('quote_version_status', [
  'draft',
  'issued',
  'superseded',
  'accepted',
  'rejected',
]);

export const approvalDecisionEnum = pgEnum('approval_decision', ['approved', 'rejected']);

/** Doc 16 §5.4 — the four V1 cost families. */
export const costFamilyEnum = pgEnum('cost_family', [
  'direct_project',
  'shared',
  'business_overhead',
  'asset_capital',
]);

export const expenseStatusEnum = pgEnum('expense_status', ['draft', 'finalized', 'void']);

export const allocationTargetEnum = pgEnum('allocation_target', ['project', 'overhead']);

/** Explicit org vs project cost routing (0084). */
export const allocationIntentEnum = pgEnum('allocation_intent', [
  'project_allocate',
  'auto_pool',
  'company_only',
]);

export const allocationMethodEnum = pgEnum('allocation_method', [
  'manual_amount',
  'manual_percent',
  'contract_weight',
  'labor_hours_weight',
  'direct_cost_weight',
  'equal_split',
]);

/** Snapshot lifecycle for automatic allocation runs (Wave 2). */
export const allocationRunStatusEnum = pgEnum('allocation_run_status', [
  'draft',
  'applied',
  'superseded',
]);

/**
 * How source NET is split into period slices before weight allocation (Wave 3).
 * Independent of expense invoice recurrence.
 */
export const allocationScheduleModeEnum = pgEnum('allocation_schedule_mode', [
  'one_time',
  'monthly',
  'annual',
  'custom',
]);

export const vendorTypeEnum = pgEnum('vendor_type', ['supplier', 'subcontractor', 'both', 'other']);

export const vendorStatusEnum = pgEnum('vendor_status', ['active', 'inactive']);

export const employeeStatusEnum = pgEnum('employee_status', ['active', 'inactive']);

export const rateUnitEnum = pgEnum('rate_unit', ['hourly', 'daily', 'monthly']);

export const laborComponentBasisEnum = pgEnum('labor_component_basis', ['amount', 'percent']);

export const timeEntryKindEnum = pgEnum('time_entry_kind', ['project', 'non_project']);

/** Doc 65 D5 — finalized records are voided/adjusted, never silently rewritten. */
export const billingStatusEnum = pgEnum('billing_status', ['draft', 'finalized', 'void']);

export const billingKindEnum = pgEnum('billing_kind', ['invoice', 'credit_note', 'advance', 'retention_release']);

export const paymentStatusEnum = pgEnum('payment_status', ['recorded', 'void']);

/** NET = business collection ex-VAT; GROSS = cash received incl. VAT. */
export const paymentAmountBasisEnum = pgEnum('payment_amount_basis', ['net', 'gross']);

export const documentStatusEnum = pgEnum('document_status', ['pending', 'available', 'deleted']);

export const documentOwnerTypeEnum = pgEnum('document_owner_type', [
  'project',
  'client',
  'vendor',
  'expense',
  'change_request',
  'change_order',
  'approval',
  'billing_record',
  'quote_version',
  'employee',
  'organization',
  'procurement_rfq',
  'purchase_order',
  'ap_bill',
  'daily_log',
  'punch_list_item',
  'inspection',
  'compliance_artifact',
  'asset',
  'inventory_item',
  'form_submission',
  'contract',
  'work_order',
  'subcontract_agreement',
  'safety_record',
  'timesheet',
  'warranty_coverage',
  'warranty_issue',
  'closeout',
  'outbound_communication',
  'calendar_event',
  'task',
  'task_comment',
  'private_work',
]);

export const taxMethodEnum = pgEnum('tax_method', ['percentage', 'exempt', 'zero_rated']);

// ─── Universal Work Management (0096+) ───────────────────────────────────────

export const orgProfileTypeEnum = pgEnum('org_profile_type', [
  'contractor',
  'subcontractor',
  'architect',
  'engineer',
  'consultant',
  'project_manager',
  'developer',
  'supervisor',
  'other',
]);

export const workspaceTypeEnum = pgEnum('workspace_type', [
  'project_linked',
  'org_internal',
  'team',
]);

export const workspaceVisibilityEnum = pgEnum('workspace_visibility', [
  'organization',
  'restricted',
  'team',
]);

export const workspaceMemberAccessLevelEnum = pgEnum('workspace_member_access_level', [
  'viewer',
  'contributor',
  'manager',
]);

export const taskStatusEnum = pgEnum('task_status', [
  'todo',
  'in_progress',
  'in_review',
  'blocked',
  'done',
  'cancelled',
]);

export const taskPriorityEnum = pgEnum('task_priority', [
  'none',
  'low',
  'medium',
  'high',
  'urgent',
]);

export const taskSourceEnum = pgEnum('task_source', [
  'manual',
  'template',
  'automation',
  'meeting_action',
  'recurrence',
]);

export const taskDependencyTypeEnum = pgEnum('task_dependency_type', [
  'finish_to_start',
  'blocked_by',
]);

export const taskActivityEventTypeEnum = pgEnum('task_activity_event_type', [
  'created',
  'status_changed',
  'bucket_changed',
  'assigned',
  'due_date_changed',
  'priority_changed',
  'comment_added',
  'attachment_added',
  'attachment_removed',
  'checklist_completed',
  'approval_result',
  'dependency_added',
  'dependency_removed',
  'completed',
  'reopened',
  'archived',
  'label_added',
  'recurrence_generated',
  'automation_changed',
  'system_generated',
  'subtask_added',
  'task_duplicated',
  'template_saved',
  'task_from_template',
]);

export const taskRecurrenceOccurrenceStatusEnum = pgEnum('task_recurrence_occurrence_status', [
  'pending',
  'generated',
  'skipped',
  'cancelled',
]);

export const taskReminderTypeEnum = pgEnum('task_reminder_type', [
  'on_due',
  'day_before',
  'custom',
]);

export const savedListViewScopeEnum = pgEnum('saved_list_view_scope', [
  'private',
  'organization',
]);

export const meetingAttendeeTypeEnum = pgEnum('meeting_attendee_type', [
  'org_member',
  'employee',
  'external_contact',
  'display_name',
]);

export const contactRoleEnum = pgEnum('contact_role', ['primary', 'billing', 'site', 'other']);

export const identifierTypeEnum = pgEnum('identifier_type', [
  'tax_id',
  'company_number',
  'vat_number',
  'license_number',
  'other',
]);

/**
 * Doc 05 §9 — when does the owner expect to invoice for an approved change?
 * Stored on the change_order row so the billing team can route it correctly.
 * Does NOT auto-create any billing record (decision: link-only, no auto-create).
 */
export const billingConditionEnum = pgEnum('billing_condition', [
  /** Bill immediately — show a "Create billing record" nudge on the change detail page. */
  'immediate',
  /** Bill as part of a billing-plan milestone — show a "Link to billing plan" nudge. */
  'milestone',
  /** Custom payment terms attached to the change (e.g. % up-front + % on delivery). */
  'custom_terms',
  /** Deferred — no billing action yet; tracked for completeness. */
  'deferred',
]);

import {
  NOTIFICATION_SOURCE_FAMILIES,
  type NotificationSourceFamily,
} from './badge-sync';

function add(target: Set<NotificationSourceFamily>, ...families: NotificationSourceFamily[]): void {
  for (const family of families) target.add(family);
}

function starts(action: string, prefix: string): boolean {
  return action.startsWith(prefix);
}

/**
 * Families invalidated by one audited business write.
 * A task comment and a collaboration comment are absent on purpose.
 */
export function notificationFamiliesForAudit(action: string): NotificationSourceFamily[] {
  const families = new Set<NotificationSourceFamily>();

  if (
    starts(action, 'billing_record.') ||
    starts(action, 'billing_plan.') ||
    starts(action, 'payment.') ||
    starts(action, 'month_close.') ||
    action === 'retention.released'
  ) {
    add(families, 'finance_ar');
  }
  if (
    starts(action, 'ap.') ||
    action === 'subcontract_claim.ap_bill_drafted' ||
    starts(action, 'vendor.')
  ) {
    add(families, 'finance_ap');
  }
  if (
    starts(action, 'attendance.') ||
    starts(action, 'time_entry.') ||
    starts(action, 'timesheet.') ||
    starts(action, 'employee_month_cost.')
  ) {
    add(families, 'attendance');
  }
  if (starts(action, 'expense.')) add(families, 'expenses');
  if (starts(action, 'private_work.')) add(families, 'finance_ar');
  if (
    starts(action, 'subcontract.') ||
    starts(action, 'subcontract_claim.') ||
    starts(action, 'subcontract_change.') ||
    starts(action, 'subcontract_agreement.') ||
    starts(action, 'subcontract_payment_hold.') ||
    starts(action, 'subcontract_work_line.') ||
    starts(action, 'subcontract_deduction.') ||
    starts(action, 'subcontract_advance.') ||
    starts(action, 'purchase_order.')
  ) {
    add(families, 'finance_ap');
  }
  if (
    starts(action, 'change_order.') ||
    action === 'change_request.approved' ||
    starts(action, 'business_profitability.') ||
    starts(action, 'rate_version.') ||
    starts(action, 'tax_rule.') ||
    starts(action, 'boq_progress.') ||
    starts(action, 'boq_sub_valuation.') ||
    action === 'boq_change.allocated'
  ) {
    add(families, 'projects_budget');
  }
  if (
    starts(action, 'inventory_cost') ||
    starts(action, 'material_usage.') ||
    starts(action, 'equipment_usage.')
  ) {
    add(families, 'expenses');
  }
  if (
    action === 'expense.finalized' ||
    action === 'expense.voided' ||
    action === 'expense.restored' ||
    starts(action, 'expense.payment') ||
    starts(action, 'employee_month_cost.') ||
    starts(action, 'budget.') ||
    action === 'contract.value_recorded' ||
    action === 'contract.additional_created' ||
    action === 'contract.updated'
  ) {
    add(families, 'projects_budget');
  }
  if (
    action === 'contract.value_recorded' ||
    action === 'contract.additional_created' ||
    action === 'contract.updated'
  ) {
    add(families, 'boq');
  }
  if (starts(action, 'payroll.')) add(families, 'payroll');
  if (starts(action, 'approval_request.')) add(families, 'approvals');
  if (starts(action, 'compliance.artifact')) add(families, 'compliance');
  if (starts(action, 'maintenance_record.') || starts(action, 'asset.')) add(families, 'maintenance');
  if (starts(action, 'boq')) add(families, 'boq');
  if (action === 'boq_progress.billing_created') add(families, 'finance_ar');
  if (
    starts(action, 'quick_capture.processing_') ||
    action === 'quick_capture.approved' ||
    action === 'quick_capture.rejected'
  ) {
    add(families, 'ocr');
  }
  if (
    starts(action, 'punch_list') ||
    starts(action, 'inspection.') ||
    starts(action, 'safety_') ||
    starts(action, 'daily_log.')
  ) {
    add(families, 'field');
  }
  if (
    starts(action, 'closeout.') ||
    starts(action, 'warranty.') ||
    starts(action, 'warranty_report.') ||
    action === 'agreement_closeout.closed' ||
    action === 'handover_item.submitted'
  ) {
    add(families, 'closeout');
  }
  if (
    starts(action, 'automation_rule.') ||
    starts(action, 'recurring_financial_draft.') ||
    starts(action, 'service_recurrence.')
  ) {
    add(families, 'automations');
  }
  if (starts(action, 'communication.')) add(families, 'communications');
  if (
    starts(action, 'storage.') ||
    starts(action, 'document.uploaded') ||
    starts(action, 'document.finalized') ||
    starts(action, 'document.deleted') ||
    starts(action, 'document.storage')
  ) {
    add(families, 'storage');
  }
  if (starts(action, 'statutory_document.')) add(families, 'statutory');
  if (starts(action, 'milestone.') || action === 'task.dependency_gate_overridden' || starts(action, 'task_external.')) {
    add(families, 'tasks');
  }
  if (
    starts(action, 'subcontract_claim.') ||
    starts(action, 'subcontract_deduction.') ||
    starts(action, 'subcontract_payment_hold.') ||
    starts(action, 'subcontract_agreement.') ||
    starts(action, 'subcontract_work_line.') ||
    starts(action, 'subcontract_change.') ||
    starts(action, 'rfi.') ||
    starts(action, 'submittal.') ||
    starts(action, 'coordination_') ||
    starts(action, 'defect.') ||
    starts(action, 'drawing') ||
    starts(action, 'evidence.') ||
    starts(action, 'site_instruction.') ||
    starts(action, 'compliance_requirement.') ||
    starts(action, 'compliance_document.') ||
    starts(action, 'task_external.') ||
    starts(action, 'document_share.')
  ) {
    add(families, 'dg');
  }

  return NOTIFICATION_SOURCE_FAMILIES.filter((family) => families.has(family));
}

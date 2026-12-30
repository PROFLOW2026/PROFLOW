import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The two migration runners disagree unless the journal is maintained by hand.
 *
 * `drizzle/scripts/migrate.ts` - the only path to a real environment - asks the
 * Drizzle migrator for the entries in `meta/_journal.json`, while the test
 * harnesses apply **journal entries only** (`readMigrations` in `tests/setup/database.ts`).
 * SQL under `drizzle/migrations/` without a journal row stays pending until Owner approval.
 */

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'drizzle/migrations');
const TAG_PATTERN = /^\d{4}_[a-z0-9_]+$/;

interface Journal {
  readonly entries: readonly {
    readonly idx: number;
    readonly tag: string;
    readonly when: number;
  }[];
}

async function loadJournal(): Promise<Journal> {
  return JSON.parse(
    await readFile(path.join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8'),
  ) as Journal;
}

describe('migration journal', () => {
  it('lists every journal tag with a matching SQL file on disk', async () => {
    const entries = await readdir(MIGRATIONS_DIR);
    const sqlFiles = new Set(entries.filter((entry) => entry.endsWith('.sql')));
    const journal = await loadJournal();

    for (const entry of journal.entries) {
      expect(sqlFiles.has(`${entry.tag}.sql`), `missing ${entry.tag}.sql`).toBe(true);
    }
  });

  it('includes Gate B migrations 0183–0194 in journal order after 0182', async () => {
    const gateB = [
      '0183_expense_installment_payments_rls_permissions',
      '0184_crm_permission_rls',
      '0185_rls_0009_0011_sibling_tables',
      '0186_contract_value_events_rls_and_0174_grants',
      '0187_statutory_document_share_links',
      '0188_task_collaboration',
      '0189_expenses_closed_period_guard_payment_columns',
      '0190_connected_contract_value_projections',
      '0191_project_cover_image',
      '0192_inventory_rls',
      '0193_identity_profile_images',
      '0194_owner_arca_parent_vendor_link',
      '0195_infra_mapping',
      '0196_infra_capture_level_and_grant_locations',
      '0197_employee_notification_access',
      '0198_owner_closed_period_source_edit',
      '0199_duplicate_warnings_and_auth_rate_limits',
      '0200_exlfy_evolution_local',
      '0201_planning_baselines_project_goals',
      '0202_automation_task_scan_presets',
      '0203_tasks_work_package_id',
      '0204_tasks_work_package_composite_fk',
      '0205_electrical_takeoff',
      '0206_takeoff_sheets_unique_per_file',
      '0207_takeoff_persistence_modes',
      '0210_takeoff_delete_archive_version_guard',
      '0211_demo_markers',
      '0212_demo_takeoff_purge_guard',
      '0213_boq_nodes_acl_restore_after_0205',
      '0214_boq_work_grants_after_0213',
      '0215_demo_session_cleanup',
      '0216_takeoff_catalog_types_library_write',
      '0217_external_professional_tools',
      '0218_takeoff_design_offices',
      '0219_takeoff_library_relations',
      '0220_takeoff_boq_templates',
      '0222_takeoff_approval_library_use',
      '0223_notification_badge_sync',
      '0224_panel_designer',
      '0225_private_works',
      '0226_takeoff_analysis_library_use',
      '0227_takeoff_discipline_meanings',
      '0228_takeoff_library_meanings_force_rls',
      '0229_project_lifecycle_and_year_summary',
    ] as const;
    const tags = (await loadJournal()).entries.map((entry) => entry.tag);
    const tail = tags.slice(tags.indexOf('0182_expense_installment_payments_grants') + 1);
    expect(tail).toEqual([...gateB]);
  });

  it('numbers entries consecutively from zero', async () => {
    const journal = await loadJournal();

    expect(journal.entries.map((entry) => entry.idx)).toEqual(
      journal.entries.map((_, index) => index),
    );
  });

  it('uses stable tag shape, unique numeric prefixes, and increasing when', async () => {
    const journal = await loadJournal();
    const prefixes = new Set<string>();
    let previousWhen = -Infinity;

    for (const entry of journal.entries) {
      expect(entry.tag).toMatch(TAG_PATTERN);
      const prefix = entry.tag.slice(0, 4);
      expect(prefixes.has(prefix)).toBe(false);
      prefixes.add(prefix);
      expect(entry.when).toBeGreaterThan(previousWhen);
      previousWhen = entry.when;
    }
  });

  it('keeps frozen 0012 content-present; 0013 remains in journal chain', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);

    expect(tags).toContain('0012_ap_vendor_portal');
    expect(tags).toContain('0013_document_owner_types');

    const sql = await readFile(
      path.join(MIGRATIONS_DIR, '0012_ap_vendor_portal.sql'),
      'utf8',
    );
    // Content freeze markers - must remain; do not weaken AP/portal integrity.
    expect(sql).toContain('ap_bills');
    expect(sql).toContain('ap_po_matches');
    expect(sql).toContain('external_access_grants_scope_present');
  });

  it('orders financial allocation migrations 0014→0018 after 0013', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    const from13 = tags.slice(tags.indexOf('0013_document_owner_types'));
    expect(from13.slice(0, 6)).toEqual([
      '0013_document_owner_types',
      '0014_allocation_engine',
      '0015_project_expected_remaining_cost',
      '0016_category_allocation_policy',
      '0017_periodic_allocation',
      '0018_allocation_run_integrity',
    ]);
  });

  it('places project/job entry baseline 0019 after 0018', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0018_allocation_run_integrity')).toBeLessThan(
      tags.indexOf('0019_project_job_modes_and_entry_baseline'),
    );
  });

  it('places overnight foundations 0020 after 0019', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0019_project_job_modes_and_entry_baseline')).toBeLessThan(
      tags.indexOf('0020_overnight_foundations'),
    );

    const sql = await readFile(
      path.join(MIGRATIONS_DIR, '0020_overnight_foundations.sql'),
      'utf8',
    );
    expect(sql).toContain('ap_payments');
    expect(sql).toContain('ap_payment_applications');
    expect(sql).toContain('ap_bills_id_organization_id_uq');
    expect(sql).toContain('ap_payments_id_organization_id_uq');
    expect(sql).toContain('ap_payment_applications_payment_org_fk');
    expect(sql).toContain('ap_payment_applications_bill_org_fk');
    expect(sql).toContain('ap_payment_applications_vendor_guard');
    expect(sql).toContain('planning_work_items_id_org_project_uq');
    expect(sql).toContain('planning_dependencies_predecessor_org_project_fk');
    expect(sql).toContain('planning_dependencies_successor_org_project_fk');
    expect(sql).toContain('DROP POLICY IF EXISTS');
    expect(sql).toContain('bank_accounts');
    expect(sql).toContain('planning_work_items');
    expect(sql).toContain('ocr_extraction_jobs');
    expect(sql).toContain('ops_expense_links');
    expect(sql).toContain('external_statutory_documents');
    expect(sql).toContain('vendor_portal_ap_candidates');
  });

  it('places workforce contacts and allocations 0021 after 0020', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0020_overnight_foundations')).toBeLessThan(
      tags.indexOf('0021_workforce_contacts_and_allocations'),
    );
    expect(tags.indexOf('0021_workforce_contacts_and_allocations')).toBeLessThan(
      tags.indexOf('0022_master_completion_foundations'),
    );
    expect(tags.indexOf('0023_attendance_rls_and_role_backfill')).toBeLessThan(
      tags.indexOf('0024_next_gen_permissions_modules_work_entity'),
    );

    const sql = await readFile(
      path.join(MIGRATIONS_DIR, '0021_workforce_contacts_and_allocations.sql'),
      'utf8',
    );
    expect(sql).toContain('primary_contact_id');
    expect(sql).toContain('projects_primary_contact_id_fk');
    expect(sql).toContain('projects_primary_contact_client_guard');
    expect(sql).toContain('employee_project_assignments');
    expect(sql).toContain('employee_project_assignments_project_org_fk');
    expect(sql).toContain('employee_project_assignments_employee_org_fk');
    expect(sql).toContain('employee_month_costs');
    expect(sql).toContain('labor_allocation_runs');
    expect(sql).toContain('labor_allocation_run_lines');
    expect(sql).toContain('ap_bill_project_allocations');
    expect(sql).toContain('labor_allocation_runs_conservation_guard');
  });

  it('places master completion foundations 0022 after 0021', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0021_workforce_contacts_and_allocations')).toBeLessThan(
      tags.indexOf('0022_master_completion_foundations'),
    );
    expect(tags.indexOf('0022_master_completion_foundations')).toBeLessThan(
      tags.indexOf('0023_attendance_rls_and_role_backfill'),
    );

    const sql = await readFile(
      path.join(MIGRATIONS_DIR, '0022_master_completion_foundations.sql'),
      'utf8',
    );
    expect(sql).toContain('attendance_days');
    expect(sql).toContain('attendance_events');
    expect(sql).toContain('ap_vendor_credits');
    expect(sql).toContain('ap_credit_applications');
    expect(sql).toContain('corrects_entry_id');
    expect(sql).toContain('bulk_batch_id');
    expect(sql).toContain('vendor_engagements');
    expect(sql).toContain('time_entries_corrects_entry_org_fk');
    expect(sql).toContain('ap_vendor_credits_project_org_fk');
    expect(sql).toContain('ap_vendor_credits_guard');
  });

  it('places attendance RLS hardening 0023 after 0022', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0022_master_completion_foundations')).toBeLessThan(
      tags.indexOf('0023_attendance_rls_and_role_backfill'),
    );
    expect(tags.indexOf('0023_attendance_rls_and_role_backfill')).toBeLessThan(
      tags.indexOf('0024_next_gen_permissions_modules_work_entity'),
    );

    const sql = await readFile(
      path.join(MIGRATIONS_DIR, '0023_attendance_rls_and_role_backfill.sql'),
      'utf8',
    );
    expect(sql).toContain('linked_employee_id');
    expect(sql).toContain('attendance.self');
    expect(sql).toContain('role_permissions');
    expect(sql).not.toMatch(/VARIADIC ARRAY\[[^\]]*workforce\.read/);
  });

  it('places next-gen migrations 0024–0029 after 0023', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0023_attendance_rls_and_role_backfill')).toBeLessThan(
      tags.indexOf('0024_next_gen_permissions_modules_work_entity'),
    );
    expect(tags.indexOf('0024_next_gen_permissions_modules_work_entity')).toBeLessThan(
      tags.indexOf('0025_quotes_estimates'),
    );
    expect(tags.indexOf('0028_forms_usage_command_recurring')).toBeLessThan(
      tags.indexOf('0029_next_gen_integration_hardening'),
    );
  });

  it('places gap-closure 0030 after 0029, BOQ 0032–0035 frozen, then overnight 0036–0045', async () => {
    const journal = await loadJournal();
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags.indexOf('0034_boq_lifecycle_hardening')).toBeLessThan(
      tags.indexOf('0035_boq_integrity_closure'),
    );
    expect(tags.indexOf('0035_boq_integrity_closure')).toBeLessThan(
      tags.indexOf('0036_ap_vat_net_tax_gross'),
    );
    expect(tags.indexOf('0036_ap_vat_net_tax_gross')).toBeLessThan(
      tags.indexOf('0044_inventory_locations_qty'),
    );
    expect(tags.indexOf('0044_inventory_locations_qty')).toBeLessThan(
      tags.indexOf('0045_boq_reverse_allocation_changes_approve'),
    );
      expect(tags.indexOf('0045_boq_reverse_allocation_changes_approve')).toBeLessThan(
      tags.indexOf('0046_multi_contract_projects'),
    );
    expect(tags.indexOf('0050_wave3_operations')).toBeLessThan(
      tags.indexOf('0051_review_integrity_closure'),
    );
    expect(tags.indexOf('0051_review_integrity_closure')).toBeLessThan(
      tags.indexOf('0052_product_completion'),
    );
    expect(tags.indexOf('0052_product_completion')).toBeLessThan(
      tags.indexOf('0053_estimates_opportunity'),
    );
    expect(tags.indexOf('0053_estimates_opportunity')).toBeLessThan(
      tags.indexOf('0054_product_experience'),
    );
    expect(tags.indexOf('0054_product_experience')).toBeLessThan(
      tags.indexOf('0055_next_gen_permissions'),
    );
    expect(tags.indexOf('0055_next_gen_permissions')).toBeLessThan(
      tags.indexOf('0056_closeout_warranty'),
    );
    expect(tags.indexOf('0056_closeout_warranty')).toBeLessThan(
      tags.indexOf('0057_communications_calendar'),
    );
    expect(tags.indexOf('0057_communications_calendar')).toBeLessThan(
      tags.indexOf('0058_automations_integrations_assistant'),
    );
    expect(tags.indexOf('0058_automations_integrations_assistant')).toBeLessThan(
      tags.indexOf('0059_dynamic_experience'),
    );
    expect(tags.indexOf('0059_dynamic_experience')).toBeLessThan(
      tags.indexOf('0060_business_catalog_refinement'),
    );
    expect(tags.indexOf('0060_business_catalog_refinement')).toBeLessThan(
      tags.indexOf('0061_ops_expense_usage_kinds'),
    );
    expect(tags.indexOf('0061_ops_expense_usage_kinds')).toBeLessThan(
      tags.indexOf('0062_organization_branding'),
    );
    expect(tags.indexOf('0062_organization_branding')).toBeLessThan(
      tags.indexOf('0063_branding_billing_freeze_permission'),
    );
    expect(tags.indexOf('0063_branding_billing_freeze_permission')).toBeLessThan(
      tags.indexOf('0064_payment_terms_eom_90_120'),
    );
    expect(tags.indexOf('0064_payment_terms_eom_90_120')).toBeLessThan(
      tags.indexOf('0065_project_billing_plans'),
    );
    expect(tags.indexOf('0065_project_billing_plans')).toBeLessThan(
      tags.indexOf('0066_workforce_time_integrity'),
    );
    expect(tags.indexOf('0066_workforce_time_integrity')).toBeLessThan(
      tags.indexOf('0067_time_entry_cost_snapshot_fill'),
    );
    expect(tags.indexOf('0067_time_entry_cost_snapshot_fill')).toBeLessThan(
      tags.indexOf('0068_rate_versions_working_days_per_month'),
    );
    expect(tags.indexOf('0068_rate_versions_working_days_per_month')).toBeLessThan(
      tags.indexOf('0069_true_cost_profitability'),
    );
    expect(tags.indexOf('0069_true_cost_profitability')).toBeLessThan(
      tags.indexOf('0070_financial_classification_architecture'),
    );
    expect(tags.indexOf('0070_financial_classification_architecture')).toBeLessThan(
      tags.indexOf('0071_internal_financial_editability'),
    );
    expect(tags.indexOf('0071_internal_financial_editability')).toBeLessThan(
      tags.indexOf('0072_recurring_auto_finalize_run_guard'),
    );
    expect(tags.indexOf('0072_recurring_auto_finalize_run_guard')).toBeLessThan(
      tags.indexOf('0073_financial_rls_permission_gates'),
    );
    expect(tags.indexOf('0073_financial_rls_permission_gates')).toBeLessThan(
      tags.indexOf('0076_subcontract_advances'),
    );
    expect(tags.indexOf('0076_subcontract_advances')).toBeLessThan(
      tags.indexOf('0077_billing_records_rls_boq_finalize'),
    );
    expect(tags.indexOf('0077_billing_records_rls_boq_finalize')).toBeLessThan(
      tags.indexOf('0080_recurring_template_payment_occurrences'),
    );
    expect(tags.indexOf('0081_payment_instruments')).toBeLessThan(
      tags.indexOf('0082_billing_vat_repair_and_invariant'),
    );
    expect(tags.indexOf('0082_billing_vat_repair_and_invariant')).toBeLessThan(
      tags.indexOf('0083_payment_amount_basis'),
    );
    expect(tags.indexOf('0083_payment_amount_basis')).toBeLessThan(
      tags.indexOf('0084_allocation_intent_company_only'),
    );
    expect(tags.indexOf('0084_allocation_intent_company_only')).toBeLessThan(
      tags.indexOf('0085_labor_allocation_company_only_conservation'),
    );
    expect(tags.indexOf('0085_labor_allocation_company_only_conservation')).toBeLessThan(
      tags.indexOf('0086_attendance_overtime_flag'),
    );
    expect(tags.indexOf('0086_attendance_overtime_flag')).toBeLessThan(
      tags.indexOf('0087_external_organization_storage'),
    );
    expect(tags.indexOf('0087_external_organization_storage')).toBeLessThan(
      tags.indexOf('0088_employee_app_foundations'),
    );
    expect(tags.indexOf('0088_employee_app_foundations')).toBeLessThan(
      tags.indexOf('0089_employee_app_table_grants'),
    );
    expect(tags.indexOf('0089_employee_app_table_grants')).toBeLessThan(
      tags.indexOf('0090_employee_app_global_username'),
    );
    expect(tags.indexOf('0090_employee_app_global_username')).toBeLessThan(
      tags.indexOf('0091_employee_app_temp_pin_sealed'),
    );
    expect(tags.indexOf('0091_employee_app_temp_pin_sealed')).toBeLessThan(
      tags.indexOf('0092_payroll_obligation_source'),
    );
    expect(tags.indexOf('0092_payroll_obligation_source')).toBeLessThan(
      tags.indexOf('0093_invoicing_sumit_hardening'),
    );
    expect(tags.indexOf('0093_invoicing_sumit_hardening')).toBeLessThan(
      tags.indexOf('0094_statutory_receipt_payment_link'),
    );
    expect(tags.indexOf('0094_statutory_receipt_payment_link')).toBeLessThan(
      tags.indexOf('0095_external_expense_imports'),
    );
    expect(tags.indexOf('0095_external_expense_imports')).toBeLessThan(
      tags.indexOf('0096_uwm_org_profile'),
    );
    expect(tags.indexOf('0112_uwm_approval_task_entity')).toBeLessThan(
      tags.indexOf('0113_uwm_owner_admin_permissions_and_module'),
    );
    expect(tags.indexOf('0113_uwm_owner_admin_permissions_and_module')).toBeLessThan(
      tags.indexOf('0114_uwm_table_grants'),
    );
    expect(tags.indexOf('0114_uwm_table_grants')).toBeLessThan(
      tags.indexOf('0115_uwm_task_activity_extensions'),
    );
    expect(tags.indexOf('0115_uwm_task_activity_extensions')).toBeLessThan(
      tags.indexOf('0116_task_reminders'),
    );
    expect(tags.indexOf('0116_task_reminders')).toBeLessThan(
      tags.indexOf('0117_task_document_attachments'),
    );
    expect(tags.indexOf('0117_task_document_attachments')).toBeLessThan(
      tags.indexOf('0118_task_document_owner_access_correction'),
    );
    expect(tags.indexOf('0118_task_document_owner_access_correction')).toBeLessThan(
      tags.indexOf('0119_meetings_read_org_scope'),
    );
    expect(tags.indexOf('0119_meetings_read_org_scope')).toBeLessThan(
      tags.indexOf('0120_storage_documents_read_rls_and_member_folder_grants'),
    );
    expect(tags.indexOf('0120_storage_documents_read_rls_and_member_folder_grants')).toBeLessThan(
      tags.indexOf('0121_employee_storage_permission_rls_correction'),
    );
    expect(tags.indexOf('0121_employee_storage_permission_rls_correction')).toBeLessThan(
      tags.indexOf('0122_employee_document_number_permission'),
    );
    expect(tags.indexOf('0122_employee_document_number_permission')).toBeLessThan(
      tags.indexOf('0123_projects_root_semantic'),
    );
    expect(tags.indexOf('0123_projects_root_semantic')).toBeLessThan(
      tags.indexOf('0124_employee_operational_rls_alignment'),
    );
    expect(tags.indexOf('0125_ap_bill_inventory_layers_and_net_90_120')).toBeLessThan(
      tags.indexOf('0126_ap_bill_line_inventory_layers'),
    );
    expect(tags.indexOf('0126_ap_bill_line_inventory_layers')).toBeLessThan(
      tags.indexOf('0127_ap_bill_line_inventory_provenance'),
    );
    expect(tags.indexOf('0127_ap_bill_line_inventory_provenance')).toBeLessThan(
      tags.indexOf('0128_project_context_null_safe'),
    );
    expect(tags.indexOf('0128_project_context_null_safe')).toBeLessThan(
      tags.indexOf('0129_expense_cash_installment_schedule'),
    );
    expect(tags.indexOf('0129_expense_cash_installment_schedule')).toBeLessThan(
      tags.indexOf('0130_core_completion_foundations'),
    );
    expect(tags.indexOf('0130_core_completion_foundations')).toBeLessThan(
      tags.indexOf('0131_quick_capture_inbox'),
    );
    expect(tags.indexOf('0131_quick_capture_inbox')).toBeLessThan(
      tags.indexOf('0132_material_market_monitor'),
    );
    expect(tags.indexOf('0148_quick_capture_table_grants')).toBeLessThan(
      tags.indexOf('0149_org_project_task_templates'),
    );
    expect(tags.indexOf('0149_org_project_task_templates')).toBeLessThan(
      tags.indexOf('0150_org_project_task_template_assignees'),
    );
    expect(tags.indexOf('0150_org_project_task_template_assignees')).toBeLessThan(
      tags.indexOf('0151_expense_project_finalize_without_category'),
    );
    expect(tags.indexOf('0151_expense_project_finalize_without_category')).toBeLessThan(
      tags.indexOf('0152_quotes_root_and_text_blocks'),
    );
    expect(tags.indexOf('0152_quotes_root_and_text_blocks')).toBeLessThan(
      tags.indexOf('0153_quote_text_blocks_rls'),
    );
    expect(tags.indexOf('0153_quote_text_blocks_rls')).toBeLessThan(
      tags.indexOf('0154_project_team_capabilities'),
    );
    expect([...tags].sort()).toEqual(tags);
    expect(tags).toContain('0171_retention_release_service_grant');
    expect(tags).toContain('0172_notification_attention_badge_snapshot');
    expect(tags.indexOf('0171_retention_release_service_grant')).toBeLessThan(
      tags.indexOf('0172_notification_attention_badge_snapshot'),
    );
    expect(tags.at(-1)).toBe('0229_project_lifecycle_and_year_summary');
    expect(tags.at(-2)).toBe('0228_takeoff_library_meanings_force_rls');
    expect(tags.at(-3)).toBe('0227_takeoff_discipline_meanings');
    expect(tags.at(-4)).toBe('0226_takeoff_analysis_library_use');
    expect(tags.at(-5)).toBe('0225_private_works');
    expect(tags.at(-6)).toBe('0224_panel_designer');
    expect(tags.at(-7)).toBe('0223_notification_badge_sync');
    expect(tags.at(-8)).toBe('0222_takeoff_approval_library_use');
    expect(tags.at(-9)).toBe('0220_takeoff_boq_templates');
    expect(tags.at(-10)).toBe('0219_takeoff_library_relations');
    expect(tags.at(-11)).toBe('0218_takeoff_design_offices');
    expect(tags.at(-12)).toBe('0217_external_professional_tools');
    expect(tags.at(-13)).toBe('0216_takeoff_catalog_types_library_write');
    expect(tags.at(-14)).toBe('0215_demo_session_cleanup');
    expect(tags.at(-15)).toBe('0214_boq_work_grants_after_0213');
    expect(tags).not.toContain('0221_takeoff_library_unique_cutover');
    expect(tags.indexOf('0181_owner_bms_installment_payment_backfill')).toBeLessThan(
      tags.indexOf('0182_expense_installment_payments_grants'),
    );
    expect(tags.indexOf('0172_notification_attention_badge_snapshot')).toBeLessThan(
      tags.indexOf('0173_force_rls_five_tables'),
    );
    expect(tags.indexOf('0173_force_rls_five_tables')).toBeLessThan(
      tags.indexOf('0174_audit_events_contracts_select_rls'),
    );
    expect(tags.indexOf('0174_audit_events_contracts_select_rls')).toBeLessThan(
      tags.indexOf('0175_attendance_correction_requests_service_policy'),
    );
    expect(tags.indexOf('0175_attendance_correction_requests_service_policy')).toBeLessThan(
      tags.indexOf('0176_project_access_mode_default_selected'),
    );
    expect(tags.indexOf('0176_project_access_mode_default_selected')).toBeLessThan(
      tags.indexOf('0177_tasks_uwm_scale_indexes'),
    );
    expect(tags.indexOf('0177_tasks_uwm_scale_indexes')).toBeLessThan(
      tags.indexOf('0178_contractor_username_org_update'),
    );
    expect(tags.indexOf('0178_contractor_username_org_update')).toBeLessThan(
      tags.indexOf('0179_connected_projects'),
    );
    expect(tags.indexOf('0179_connected_projects')).toBeLessThan(
      tags.indexOf('0180_expense_installment_payments'),
    );
    expect(tags.indexOf('0180_expense_installment_payments')).toBeLessThan(
      tags.indexOf('0181_owner_bms_installment_payment_backfill'),
    );
    expect(tags).toContain('0177_tasks_uwm_scale_indexes');
    expect(tags).toContain('0178_contractor_username_org_update');
    expect(tags).toContain('0179_connected_projects');
    expect(tags).toContain('0180_expense_installment_payments');
    expect(tags).toContain('0181_owner_bms_installment_payment_backfill');

    const sql66 = await readFile(
      path.join(MIGRATIONS_DIR, '0066_workforce_time_integrity.sql'),
      'utf8',
    );
    expect(sql66).toContain('standard_hours_per_day');
    expect(sql66).toContain('excess_hours');
    expect(sql66).toContain('client_request_id');
    expect(sql66).toContain('time_entries_org_client_request_uq');

    const sql67 = await readFile(
      path.join(MIGRATIONS_DIR, '0067_time_entry_cost_snapshot_fill.sql'),
      'utf8',
    );
    expect(sql67.length).toBeGreaterThan(0);

    const sql68 = await readFile(
      path.join(MIGRATIONS_DIR, '0068_rate_versions_working_days_per_month.sql'),
      'utf8',
    );
    expect(sql68).toContain('working_days_per_month');

    const sql69 = await readFile(
      path.join(MIGRATIONS_DIR, '0069_true_cost_profitability.sql'),
      'utf8',
    );
    expect(sql69).toContain('general_cost_months');
    expect(sql69).toContain('expense_managerial_schedule_lines');
    expect(sql69).toContain('inventory_cost_layers');
    expect(sql69).toContain('recurring_draft_amount_versions');
    // Owner-review 0069 guards (house-style RLS, signed pool, immutability)
    expect(sql69).toContain('install_org_table_rls');
    expect(sql69).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql69).toContain('general_cost_month_frozen_guard');
    expect(sql69).toContain('recurring_draft_amount_versions_assert_no_overlap');
    expect(sql69).toContain('source_key');
    expect(sql69).toMatch(/\(0\[1-9\]\|1\[0-2\]\)/);
    expect(sql69).toContain('inventory_cost_layers_source_shape');
    expect(sql69).toContain('general_cost_months_conservation');
    expect(sql69).toMatch(/assets_source_expense_org_fk[\s\S]*ON DELETE RESTRICT/);
    expect(sql69).toMatch(/assets_source_ap_bill_org_fk[\s\S]*ON DELETE RESTRICT/);
    expect(sql69).not.toMatch(/auth\.jwt\(\)\s*->>\s*'organization_id'/);
    expect(sql69).not.toMatch(
      /ADD CONSTRAINT\s+general_cost_months_amounts_non_negative/i,
    );
    expect(sql69).toMatch(/DROP CONSTRAINT IF EXISTS general_cost_months_amounts_non_negative/);
    // Owner-final 0069 blockers (Model A, inventory integrity, recurring overlap)
    expect(sql69).toMatch(/Model A/i);
    expect(sql69).toContain('general_cost_months_id_org_currency_uq');
    expect(sql69).toContain('pg_advisory_xact_lock');
    expect(sql69).toMatch(/EXCLUDE USING gist|btree_gist/);
    expect(sql69).toContain('inventory_cost_consumptions_movement_layer_uq');
    expect(sql69).toContain('inventory_cost_consumptions_material_layer_uq');
    expect(sql69).toMatch(/inventory_cost_layers_id_org_item_uq|\(id,\s*organization_id,\s*inventory_item_id\)/);

    const sql70 = await readFile(
      path.join(MIGRATIONS_DIR, '0070_financial_classification_architecture.sql'),
      'utf8',
    );
    expect(sql70).not.toMatch(/DROP\s+TABLE/i);
    expect(sql70).not.toMatch(/DROP\s+TABLE[\s\S]*CASCADE/i);
    expect(sql70).toContain('assert_expense_recognition_gate');
    expect(sql70).toContain('assert_ap_bill_recognition_gate');
    expect(sql70).not.toContain('ap_bills_classification_status_known');
    expect(sql70).toContain('external_service');
    expect(sql70).toContain('vendor_catalog_links');
    expect(sql70).not.toMatch(/CREATE TABLE IF NOT EXISTS public\.vendor_roles/);

    const sql35 = await readFile(
      path.join(MIGRATIONS_DIR, '0035_boq_integrity_closure.sql'),
      'utf8',
    );
    expect(sql35).toContain('app.activate_project_boq');
    expect(sql35).toContain('app.boq_allocate_change');
    expect(sql35).toContain('boq_nodes_secure');
    expect(sql35).toContain('app.supersede_boq_progress_batch');
  });
});


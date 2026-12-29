-- Read-only verification of migration 0198_owner_closed_period_source_edit.
-- Do not run against Production or any shared database without separate Owner approval.
-- Journal match: drizzle/migrations/meta/_journal.json when = 1794102401000.

-- 1. Exact journal row
select id, hash, created_at
from drizzle.__drizzle_migrations
where created_at = 1794102401000;

-- 2. Function existence vs owner exception in the function body
select p.proname,
       pg_get_functiondef(p.oid) like '%is_organization_owner%' as mentions_owner
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'app'
  and p.proname in (
    'is_organization_owner',
    'closed_period_rewrite_guard',
    'expenses_closed_period_guard_v2',
    'expense_installment_payments_closed_period_guard',
    'ap_po_matches_closed_period_guard',
    'expenses_economic_settings_guard',
    'assert_ap_bill_economic_immutability_guard',
    'expense_managerial_schedule_closed_guard',
    'payment_economic_immutability_guard',
    'payment_lifecycle_guard'
  );

-- 3. Active triggers and table attachment. tgenabled = 'O' means enabled.
select c.relname as table_name,
       t.tgname as trigger_name,
       p.proname as function_name,
       t.tgenabled
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_proc p on p.oid = t.tgfoid
join pg_namespace n on n.oid = p.pronamespace
where not t.tgisinternal
  and n.nspname = 'app'
  and p.proname in (
    'closed_period_rewrite_guard',
    'expenses_closed_period_guard_v2',
    'expense_installment_payments_closed_period_guard',
    'ap_po_matches_closed_period_guard',
    'expenses_economic_settings_guard',
    'assert_ap_bill_economic_immutability_guard',
    'expense_managerial_schedule_closed_guard',
    'payment_economic_immutability_guard',
    'payment_lifecycle_guard'
  )
order by c.relname, t.tgname;

-- 4. Execute grants
select routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'app'
  and routine_name = 'is_organization_owner';

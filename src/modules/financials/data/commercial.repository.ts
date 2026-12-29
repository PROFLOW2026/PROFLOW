import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { changeRequests, contracts, contractValueEvents } from '@drizzle/schema';
import type { WorkKindFilter } from '../domain/work-pricing';
import { computeCommercialPosition } from '@/modules/commercial/domain/contract-value';
import type {
  ContractValueEventRecord,
  PendingChangeInput,
} from '@/modules/commercial/domain/types';
import type { CommercialPosition } from '@/modules/financials/domain/types';
import { sumCommercialPositions } from '@/modules/financials/domain/aggregate-commercial';
import type { DbExecutor } from '@/shared/db/types';
import { contractContributesToCurrentValue } from '@/modules/projects/domain/contract-lifecycle';
import { attachEntryBaselineContext } from '../domain/entry-baseline-context';
import { currentContractGrossFromOriginal } from '../domain/contract-gross';
import { sqlFirstRow, sqlRows } from './sql-rows';

export interface ContractCommercialSlice {
  readonly contractId: string;
  readonly projectId: string;
  readonly isPrimary: boolean;
  readonly name: string | null;
  readonly contractType: string;
  readonly status: string;
  readonly currency: string;
  readonly position: CommercialPosition;
  readonly skippedForeignCurrency?: boolean;
}

export interface ProjectCommercialData {
  readonly currency: string;
  readonly position: CommercialPosition;
  /** Present when loaded from the commercial repository; omitted in unit fixtures. */
  readonly perContract?: readonly ContractCommercialSlice[];
  readonly excludedForeignCurrencyContractCount?: number;
}

interface PendingChangeRow extends PendingChangeInput {
  readonly contractId: string | null;
}

function toValueEvents(
  events: readonly (typeof contractValueEvents.$inferSelect)[],
): ContractValueEventRecord[] {
  return events.map((event) => ({
    id: event.id,
    organizationId: event.organizationId,
    contractId: event.contractId,
    projectId: event.projectId,
    kind: event.kind as ContractValueEventRecord['kind'],
    amount: event.amount,
    currency: event.currency,
    changeOrderId: event.changeOrderId,
    effectiveDate: event.effectiveDate,
  }));
}

function pendingForContract(
  pending: readonly PendingChangeRow[],
  contractId: string,
  isPrimary: boolean,
): PendingChangeInput[] {
  // Unscoped (contract_id IS NULL) rows are grandfathered onto the primary only.
  return pending.filter(
    (row) => row.contractId === contractId || (row.contractId == null && isPrimary),
  );
}

function positionForContract(
  contract: typeof contracts.$inferSelect,
  events: readonly (typeof contractValueEvents.$inferSelect)[],
  pending: readonly PendingChangeRow[],
): CommercialPosition {
  const position = attachEntryBaselineContext(
    computeCommercialPosition({
      valueEvents: toValueEvents(events),
      pendingChanges: pendingForContract(pending, contract.id, contract.isPrimary),
      currency: contract.currency,
      originalValueFallback: contract.originalValueAmount,
    }),
    contract,
  );
  return {
    ...position,
    currentContractGross: currentContractGrossFromOriginal({
      currentNet: position.currentContractValue,
      originalNetAmount: contract.originalValueAmount,
      originalGrossAmount: contract.originalGrossAmount,
    }),
  };
}

function aggregateProjectContracts(
  contractRows: readonly (typeof contracts.$inferSelect)[],
  eventsByContract: Map<string, (typeof contractValueEvents.$inferSelect)[]>,
  pending: readonly PendingChangeRow[],
  baseCurrency: string,
): ProjectCommercialData {
  const perContract: ContractCommercialSlice[] = [];
  const included: CommercialPosition[] = [];
  let excludedForeignCurrencyContractCount = 0;

  for (const contract of contractRows) {
    const position = positionForContract(
      contract,
      eventsByContract.get(contract.id) ?? [],
      pending,
    );
    const skipped = contract.currency.toUpperCase() !== baseCurrency.toUpperCase();
    perContract.push({
      contractId: contract.id,
      projectId: contract.projectId,
      isPrimary: contract.isPrimary,
      name: contract.name,
      contractType: contract.contractType,
      status: contract.status,
      currency: contract.currency,
      position,
      skippedForeignCurrency: skipped,
    });
    if (skipped) {
      excludedForeignCurrencyContractCount += 1;
      continue;
    }
    // Closed/cancelled stay visible per contract (history) but are not current value.
    if (!contractContributesToCurrentValue(contract.status)) continue;
    included.push(position);
  }

  return {
    currency: baseCurrency,
    position: sumCommercialPositions(included, baseCurrency),
    perContract,
    excludedForeignCurrencyContractCount,
  };
}

function resolveBaseCurrency(
  contractRows: readonly (typeof contracts.$inferSelect)[],
): string {
  const primary = contractRows.find((row) => row.isPrimary);
  return (primary ?? contractRows[0]!).currency;
}

export interface ProjectCommercialBundle {
  readonly commercial: ProjectCommercialData;
  readonly contractRows: readonly (typeof contracts.$inferSelect)[];
  readonly valueEvents: readonly ContractValueEventRecord[];
}

async function fetchProjectCommercialInputs(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<{
  contractRows: (typeof contracts.$inferSelect)[];
  eventsByContract: Map<string, (typeof contractValueEvents.$inferSelect)[]>;
  pendingChanges: PendingChangeRow[];
  valueEvents: ContractValueEventRecord[];
} | null> {
  const bundleRow = sqlFirstRow<{
    contracts: Record<string, unknown>[] | null;
    valueEvents: Record<string, unknown>[] | null;
    pendingChanges: {
      contract_id: string | null;
      status: string;
      direction: string;
      requested_amount: string | null;
      currency: string;
      priced_amount: string | null;
    }[] | null;
  }>(
    await db.execute(sql`
      with project_contracts as (
        select c.*
        from contracts c
        where c.organization_id = ${organizationId}::uuid
          and c.project_id = ${projectId}::uuid
          and c.archived_at is null
      )
      select
        (select coalesce(jsonb_agg(to_jsonb(pc)), '[]'::jsonb) from project_contracts pc) as contracts,
        (select coalesce(jsonb_agg(to_jsonb(cve)), '[]'::jsonb)
         from contract_value_events cve
         where cve.organization_id = ${organizationId}::uuid
           and cve.contract_id in (select id from project_contracts)) as "valueEvents",
        (select coalesce(jsonb_agg(jsonb_build_object(
          'contract_id', cr.contract_id,
          'status', cr.status,
          'direction', cr.direction,
          'requested_amount', cr.requested_amount::text,
          'currency', cr.currency,
          'priced_amount', (
            select qv.subtotal_amount::text
            from quote_versions qv
            inner join quotes q on q.id = qv.quote_id
            where q.change_request_id = cr.id and qv.is_selected = true
            limit 1
          )
        )), '[]'::jsonb)
         from change_requests cr
         where cr.organization_id = ${organizationId}::uuid
           and cr.project_id = ${projectId}::uuid
           and cr.archived_at is null
           and cr.status in ('draft', 'awaiting_approval')) as "pendingChanges"
    `),
  );

  const rawContracts = bundleRow?.contracts ?? [];
  if (rawContracts.length === 0) return null;

  const contractRows = rawContracts.map(mapContractRowFromJson);
  const events = (bundleRow?.valueEvents ?? []).map(mapContractValueEventRowFromJson);
  const pendingChanges: PendingChangeRow[] = (bundleRow?.pendingChanges ?? []).map((row) => ({
    contractId: row.contract_id,
    status: row.status as PendingChangeInput['status'],
    direction: row.direction as PendingChangeInput['direction'],
    requestedAmount: row.requested_amount,
    currency: row.currency,
    pricedAmount: row.priced_amount,
  }));

  const eventsByContract = new Map<string, (typeof contractValueEvents.$inferSelect)[]>();
  for (const event of events) {
    const list = eventsByContract.get(event.contractId) ?? [];
    list.push(event);
    eventsByContract.set(event.contractId, list);
  }

  return {
    contractRows,
    eventsByContract,
    pendingChanges,
    valueEvents: toValueEvents(events),
  };
}

function mapContractRowFromJson(raw: Record<string, unknown>): typeof contracts.$inferSelect {
  return {
    id: String(raw.id),
    organizationId: String(raw.organization_id),
    projectId: String(raw.project_id),
    isPrimary: Boolean(raw.is_primary),
    contractType: String(raw.contract_type),
    contractNumber: (raw.contract_number as string | null) ?? null,
    clientId: (raw.client_id as string | null) ?? null,
    startDate: (raw.start_date as string | null) ?? null,
    endDate: (raw.end_date as string | null) ?? null,
    retentionPercent: (raw.retention_percent as string | null) ?? null,
    paymentTermId: (raw.payment_term_id as string | null) ?? null,
    name: (raw.name as string | null) ?? null,
    reference: (raw.reference as string | null) ?? null,
    status: raw.status as typeof contracts.$inferSelect.status,
    enteredValueAmount: (raw.entered_value_amount as string | null) ?? null,
    amountIncludesTax: Boolean(raw.amount_includes_tax),
    originalValueAmount: (raw.original_value_amount as string | null) ?? null,
    originalTaxAmount: (raw.original_tax_amount as string | null) ?? null,
    originalGrossAmount: (raw.original_gross_amount as string | null) ?? null,
    displayOriginalEnteredAmount: (raw.display_original_entered_amount as string | null) ?? null,
    displayOriginalNetAmount: (raw.display_original_net_amount as string | null) ?? null,
    displayOriginalTaxAmount: (raw.display_original_tax_amount as string | null) ?? null,
    displayOriginalGrossAmount: (raw.display_original_gross_amount as string | null) ?? null,
    openingReductionEnteredAmount: (raw.opening_reduction_entered_amount as string | null) ?? null,
    openingReductionNetAmount: (raw.opening_reduction_net_amount as string | null) ?? null,
    openingReductionTaxAmount: (raw.opening_reduction_tax_amount as string | null) ?? null,
    openingReductionGrossAmount: (raw.opening_reduction_gross_amount as string | null) ?? null,
    taxSnapshot: (raw.tax_snapshot as Record<string, unknown> | null) ?? null,
    currency: String(raw.currency),
    signedDate: (raw.signed_date as string | null) ?? null,
    notes: (raw.notes as string | null) ?? null,
    archivedAt: (raw.archived_at as Date | null) ?? null,
    createdAt: raw.created_at as Date,
    updatedAt: raw.updated_at as Date,
  };
}

function mapContractValueEventRowFromJson(
  raw: Record<string, unknown>,
): typeof contractValueEvents.$inferSelect {
  return {
    id: String(raw.id),
    organizationId: String(raw.organization_id),
    contractId: String(raw.contract_id),
    projectId: String(raw.project_id),
    kind: raw.kind as typeof contractValueEvents.$inferSelect.kind,
    amount: String(raw.amount),
    currency: String(raw.currency),
    changeOrderId: (raw.change_order_id as string | null) ?? null,
    effectiveDate: String(raw.effective_date),
    reason: (raw.reason as string | null) ?? null,
    actorUserId: (raw.actor_user_id as string | null) ?? null,
    createdAt: raw.created_at as Date,
    updatedAt: raw.updated_at as Date,
  };
}

/** Single contracts + events + pending fetch; shared by overview chrome and financial compose. */
export async function loadProjectCommercialBundle(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<ProjectCommercialBundle | null> {
  const inputs = await fetchProjectCommercialInputs(db, organizationId, projectId);
  if (!inputs) return null;

  return {
    commercial: aggregateProjectContracts(
      inputs.contractRows,
      inputs.eventsByContract,
      inputs.pendingChanges,
      resolveBaseCurrency(inputs.contractRows),
    ),
    contractRows: inputs.contractRows,
    valueEvents: inputs.valueEvents,
  };
}

export async function loadProjectCommercialData(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<ProjectCommercialData | null> {
  const bundle = await loadProjectCommercialBundle(db, organizationId, projectId);
  return bundle?.commercial ?? null;
}

export async function loadContractCommercialData(
  db: DbExecutor,
  organizationId: string,
  contractId: string,
): Promise<ContractCommercialSlice | null> {
  const [contract] = await db
    .select()
    .from(contracts)
    .where(
      and(
        eq(contracts.id, contractId),
        eq(contracts.organizationId, organizationId),
        isNull(contracts.archivedAt),
      ),
    )
    .limit(1);

  if (!contract) return null;

  const events = await db
    .select()
    .from(contractValueEvents)
    .where(
      and(
        eq(contractValueEvents.organizationId, organizationId),
        eq(contractValueEvents.contractId, contract.id),
      ),
    );

  const pendingResult = await db.execute(sql`
    select cr.contract_id, cr.status, cr.direction, cr.requested_amount, cr.currency,
      (
        select qv.subtotal_amount
        from quote_versions qv
        inner join quotes q on q.id = qv.quote_id
        where q.change_request_id = cr.id and qv.is_selected = true
        limit 1
      ) as priced_amount
    from change_requests cr
    where cr.organization_id = ${organizationId}
      and cr.project_id = ${contract.projectId}
      and cr.archived_at is null
      and cr.status in ('draft', 'awaiting_approval')
      and (
        cr.contract_id = ${contract.id}
        or (cr.contract_id is null and ${contract.isPrimary ? sql`true` : sql`false`})
      )
  `);

  const pendingChanges: PendingChangeRow[] = sqlRows<{
    contract_id: string | null;
    status: string;
    direction: string;
    requested_amount: string | null;
    currency: string;
    priced_amount: string | null;
  }>(pendingResult).map((row) => ({
    contractId: row.contract_id,
    status: row.status as PendingChangeInput['status'],
    direction: row.direction as PendingChangeInput['direction'],
    requestedAmount: row.requested_amount,
    currency: row.currency,
    pricedAmount: row.priced_amount,
  }));

  return {
    contractId: contract.id,
    projectId: contract.projectId,
    isPrimary: contract.isPrimary,
    name: contract.name,
    contractType: contract.contractType,
    status: contract.status,
    currency: contract.currency,
    position: positionForContract(contract, events, pendingChanges),
  };
}

/**
 * Set-based commercial positions for many projects (org rollup).
 * Same arithmetic as loadProjectCommercialData - all live contracts, summed per project.
 */
export async function loadCommercialDataForProjects(
  db: DbExecutor,
  organizationId: string,
  projectIds: readonly string[],
): Promise<Map<string, ProjectCommercialData>> {
  const result = new Map<string, ProjectCommercialData>();
  if (projectIds.length === 0) return result;

  const ids = [...projectIds];
  const contractRows = await db
    .select()
    .from(contracts)
    .where(
      and(
        eq(contracts.organizationId, organizationId),
        inArray(contracts.projectId, ids),
        isNull(contracts.archivedAt),
      ),
    );

  const contractsByProject = new Map<string, (typeof contractRows)[number][]>();
  for (const contract of contractRows) {
    const list = contractsByProject.get(contract.projectId) ?? [];
    list.push(contract);
    contractsByProject.set(contract.projectId, list);
  }

  const contractIds = contractRows.map((row) => row.id);
  const eventsByContract = new Map<string, (typeof contractValueEvents.$inferSelect)[]>();
  if (contractIds.length > 0) {
    const events = await db
      .select()
      .from(contractValueEvents)
      .where(
        and(
          eq(contractValueEvents.organizationId, organizationId),
          inArray(contractValueEvents.contractId, contractIds),
        ),
      );
    for (const event of events) {
      const list = eventsByContract.get(event.contractId) ?? [];
      list.push(event);
      eventsByContract.set(event.contractId, list);
    }
  }

  const pendingResult = await db.execute(sql`
    select cr.project_id, cr.contract_id, cr.status, cr.direction, cr.requested_amount, cr.currency,
      (
        select qv.subtotal_amount
        from quote_versions qv
        inner join quotes q on q.id = qv.quote_id
        where q.change_request_id = cr.id and qv.is_selected = true
        limit 1
      ) as priced_amount
    from change_requests cr
    where cr.organization_id = ${organizationId}
      and cr.project_id in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})
      and cr.archived_at is null
      and cr.status in ('draft', 'awaiting_approval')
  `);

  const pendingByProject = new Map<string, PendingChangeRow[]>();
  for (const row of sqlRows<{
    project_id: string;
    contract_id: string | null;
    status: string;
    direction: string;
    requested_amount: string | null;
    currency: string;
    priced_amount: string | null;
  }>(pendingResult)) {
    const list = pendingByProject.get(row.project_id) ?? [];
    list.push({
      contractId: row.contract_id,
      status: row.status as PendingChangeInput['status'],
      direction: row.direction as PendingChangeInput['direction'],
      requestedAmount: row.requested_amount,
      currency: row.currency,
      pricedAmount: row.priced_amount,
    });
    pendingByProject.set(row.project_id, list);
  }

  for (const [projectId, projectContracts] of contractsByProject) {
    result.set(
      projectId,
      aggregateProjectContracts(
        projectContracts,
        eventsByContract,
        pendingByProject.get(projectId) ?? [],
        resolveBaseCurrency(projectContracts),
      ),
    );
  }

  return result;
}

const projectFinancialHistoryExistsSql = sql`
  (
    exists (
      select 1 from billing_records br
      where br.project_id = p.id and br.organization_id = p.organization_id
    )
    or exists (
      select 1 from expenses e
      where e.project_id = p.id and e.organization_id = p.organization_id
    )
    or exists (
      select 1 from contracts c_hist
      inner join contract_value_events cve on cve.contract_id = c_hist.id
      where c_hist.project_id = p.id and c_hist.organization_id = p.organization_id
    )
    or exists (
      select 1 from time_entries te
      where te.project_id = p.id and te.organization_id = p.organization_id
    )
  )
`;

/** Matches `isBusinessResultsProject` in project-population.ts */
const businessResultsPopulationWhereSql = sql`
  p.status <> 'draft'
  and not (p.status = 'cancelled' and not ${projectFinancialHistoryExistsSql})
  and (
    ${projectFinancialHistoryExistsSql}
    or p.status in ('active', 'on_hold', 'completed', 'archived')
    or p.archived_at is not null
  )
`;

export async function sumActiveProjectContractValues(
  db: DbExecutor,
  organizationId: string,
  baseCurrency: string,
): Promise<{
  total: string;
  currency: string;
  activeCount: number;
  excludedForeignCurrencyProjectCount: number;
}> {
  const countRow = sqlFirstRow<{ count: number }>(
    await db.execute(sql`
      select count(*)::int as count
      from projects p
      where p.organization_id = ${organizationId}
        and ${businessResultsPopulationWhereSql}
    `),
  );

  const valueRow = sqlFirstRow<{
    current_value: string;
    excluded_foreign_currency_project_count: number;
  }>(
    await db.execute(sql`
      select
        coalesce(sum(event_totals.base_currency_total), 0)::text as current_value,
        count(distinct p.id) filter (where event_totals.has_foreign_currency)::int
          as excluded_foreign_currency_project_count
      from projects p
      inner join contracts c on c.project_id = p.id and c.archived_at is null
        and c.status not in ('closed', 'cancelled')
      inner join lateral (
        select
          coalesce(
            sum(cve.amount) filter (where upper(cve.currency) = upper(${baseCurrency})),
            0
          ) as base_currency_total,
          exists (
            select 1
            from contract_value_events foreign_events
            where foreign_events.contract_id = c.id
              and upper(foreign_events.currency) <> upper(${baseCurrency})
          ) as has_foreign_currency
        from contract_value_events cve
        where cve.contract_id = c.id
      ) event_totals on true
      where p.organization_id = ${organizationId}
        and ${businessResultsPopulationWhereSql}
    `),
  );

  return {
    total: valueRow?.current_value ?? '0',
    currency: baseCurrency,
    activeCount: countRow?.count ?? 0,
    excludedForeignCurrencyProjectCount:
      valueRow?.excluded_foreign_currency_project_count ?? 0,
  };
}

export async function sumUnbilledApprovedChanges(
  db: DbExecutor,
  organizationId: string,
  currency: string,
): Promise<{ amount: string; count: number }> {
  const row = sqlFirstRow<{ total: string; count: number }>(
    await db.execute(sql`
      select
        coalesce(sum(co.amount), 0)::text as total,
        count(*)::int as count
      from change_orders co
      where co.organization_id = ${organizationId}
        and co.currency = ${currency}
        and co.direction = 'addition'
        and not exists (
          select 1 from billing_lines bl
          where bl.change_order_id = co.id
            and bl.organization_id = ${organizationId}
        )
    `),
  );

  return { amount: row?.total ?? '0', count: row?.count ?? 0 };
}

function pendingChangesWorkKindSql(workKindFilter: WorkKindFilter) {
  if (workKindFilter === 'job') {
    return sql`and p.work_kind = 'job'`;
  }
  if (workKindFilter === 'project') {
    return sql`and (p.work_kind is null or p.work_kind = 'project')`;
  }
  return sql``;
}

export async function countPendingChanges(
  db: DbExecutor,
  organizationId: string,
  workKindFilter: WorkKindFilter = 'all',
): Promise<number> {
  if (workKindFilter === 'all') {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(changeRequests)
      .where(
        and(
          eq(changeRequests.organizationId, organizationId),
          isNull(changeRequests.archivedAt),
          sql`${changeRequests.status} in ('draft', 'awaiting_approval')`,
        ),
      );

    return row?.count ?? 0;
  }

  const row = sqlFirstRow<{ count: number }>(
    await db.execute(sql`
      select count(*)::int as count
      from change_requests cr
      inner join projects p on p.id = cr.project_id
      where cr.organization_id = ${organizationId}
        and cr.archived_at is null
        and cr.status in ('draft', 'awaiting_approval')
        and p.organization_id = ${organizationId}
        and p.archived_at is null
        ${pendingChangesWorkKindSql(workKindFilter)}
    `),
  );

  return row?.count ?? 0;
}

export async function countUnbilledApprovedChanges(
  db: DbExecutor,
  organizationId: string,
  workKindFilter: WorkKindFilter = 'all',
): Promise<number> {
  const workKindClause = pendingChangesWorkKindSql(workKindFilter);
  const row = sqlFirstRow<{ count: number }>(
    await db.execute(sql`
      select count(*)::int as count
      from change_orders co
      inner join projects p on p.id = co.project_id
      where co.organization_id = ${organizationId}
        and co.direction = 'addition'
        and p.organization_id = ${organizationId}
        and p.archived_at is null
        ${workKindFilter === 'all' ? sql`` : workKindClause}
        and not exists (
          select 1 from billing_lines bl
          where bl.change_order_id = co.id
            and bl.organization_id = ${organizationId}
        )
    `),
  );

  return row?.count ?? 0;
}

export function emptyCommercialPosition(currency: string): CommercialPosition {
  return computeCommercialPosition({
    valueEvents: [],
    pendingChanges: [],
    currency,
    originalValueFallback: null,
  });
}

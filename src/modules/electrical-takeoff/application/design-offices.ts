import 'server-only';

import type { OrgContext } from '@/shared/auth/context';
import { assertPermission, hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { asServiceRoleWrite } from '@/shared/db/service-role-write';
import type { TakeoffDesignOffice } from '../domain/contracts';
import { TakeoffError } from '../domain/errors';
import { isUnknownPlannerKey, normalizePlannerKey } from '../domain/planner-key';
import {
  findDesignOffice,
  findOfficeIdByPlannerKey,
  insertDesignOffice,
  listDesignOffices,
  setDefaultDesignOffice,
  updateDesignOfficeName,
} from '../data/takeoff.repository';

function toDto(row: { id: string; name: string; isDefault: boolean }): TakeoffDesignOffice {
  return { id: row.id, name: row.name, isDefault: row.isDefault };
}

function uniqueSlug(name: string, existing: ReadonlySet<string>): string {
  const base = normalizePlannerKey(name);
  const seed = isUnknownPlannerKey(base) ? `office-${crypto.randomUUID().slice(0, 8)}` : base;
  if (!existing.has(seed)) return seed;
  let n = 2;
  while (existing.has(`${seed}-${n}`)) n += 1;
  return `${seed}-${n}`;
}

export async function listDesignOfficesUseCase(context: OrgContext): Promise<TakeoffDesignOffice[]> {
  if (!hasPermission(context, PERMISSIONS.TAKEOFF_VIEW) && !hasPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE)) {
    throw new TakeoffError('forbidden');
  }
  const rows = await listDesignOffices(context.db, context.organizationId);
  return rows.map(toDto);
}

export async function createDesignOfficeUseCase(
  context: OrgContext,
  input: { name: string },
): Promise<TakeoffDesignOffice> {
  assertPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE);
  const name = input.name.trim();
  if (!name) throw new TakeoffError('office_required');
  return asServiceRoleWrite(context.db, async () => {
    const existing = await listDesignOffices(context.db, context.organizationId);
    const slugs = new Set(existing.map((row) => row.slug));
    const created = await insertDesignOffice(context.db, {
      organizationId: context.organizationId,
      name,
      slug: uniqueSlug(name, slugs),
      isDefault: existing.length === 0,
      createdByUserId: context.userId,
    });
    return toDto(created);
  });
}

export async function renameDesignOfficeUseCase(
  context: OrgContext,
  officeId: string,
  name: string,
): Promise<TakeoffDesignOffice> {
  assertPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE);
  const next = name.trim();
  if (!next) throw new TakeoffError('office_required');
  return asServiceRoleWrite(context.db, async () => {
    const row = await updateDesignOfficeName(context.db, context.organizationId, officeId, next);
    if (!row) throw new TakeoffError('not_found');
    return toDto(row);
  });
}

export async function setDefaultDesignOfficeUseCase(
  context: OrgContext,
  officeId: string,
): Promise<TakeoffDesignOffice> {
  assertPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE);
  return asServiceRoleWrite(context.db, async () => {
    const existing = await findDesignOffice(context.db, context.organizationId, officeId);
    if (!existing) throw new TakeoffError('not_found');
    const row = await setDefaultDesignOffice(context.db, context.organizationId, officeId);
    if (!row) throw new TakeoffError('not_found');
    return toDto(row);
  });
}

export async function resolveOfficePlannerKey(
  context: Pick<OrgContext, 'db' | 'organizationId'>,
  officeId: string | null | undefined,
): Promise<{ officeId: string; plannerKey: string } | null> {
  if (!officeId) return null;
  const office = await findDesignOffice(context.db, context.organizationId, officeId);
  if (!office) return null;
  return { officeId: office.id, plannerKey: office.slug };
}

export { findOfficeIdByPlannerKey };

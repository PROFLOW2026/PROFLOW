import type { OrgContext } from '@/shared/auth/context';
import { asServiceRoleWrite } from '@/shared/db/service-role-write';
import { assertAnyPermission } from '@/shared/permissions/assert';

import {
  archiveBoqTemplateRow,
  findBoqTemplateRow,
  findDesignOffice,
  listBoqTemplateRows,
  saveBoqTemplateRow,
} from '../data/takeoff.repository';
import type { TakeoffBoqTemplateDraft, TakeoffBoqTemplateSummary } from '../domain/contracts';
import {
  BoqTemplateValidationError,
  parseBoqTemplateChapters,
  resolvePreferredBoqTemplate,
  type BoqTemplateDocument,
} from '../domain/boq-template';
import { planTemplateVersionSave } from '../domain/template-versioning';
import { TakeoffError } from '../domain/errors';
import { PERMISSIONS } from '@/shared/permissions/catalog';

export async function listBoqTemplatesUseCase(context: OrgContext): Promise<TakeoffBoqTemplateSummary[]> {
  await assertAnyPermission(context, [PERMISSIONS.TAKEOFF_VIEW]);
  try {
    const rows = await listBoqTemplateRows(context.db, context.organizationId);
    return rows.map(mapTemplateRow);
  } catch {
    return [];
  }
}

export async function saveBoqTemplateUseCase(
  context: OrgContext,
  input: TakeoffBoqTemplateDraft,
): Promise<TakeoffBoqTemplateSummary> {
  await assertAnyPermission(context, [PERMISSIONS.TAKEOFF_MANAGE]);
  const officeId = input.officeId ?? null;
  if (!officeId) throw new TakeoffError('planner_key_required');
  const office = await findDesignOffice(context.db, context.organizationId, officeId);
  if (!office) throw new TakeoffError('not_found');
  let document: BoqTemplateDocument;
  try {
    document = parseBoqTemplateChapters(input.chaptersJson);
  } catch (err) {
    const detail = err instanceof BoqTemplateValidationError ? err.message : 'invalid template';
    throw new TakeoffError('catalog_invalid', detail);
  }
  const existingId =
    input.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.id)
      ? input.id
      : null;
  const existing = existingId ? await findBoqTemplateRow(context.db, context.organizationId, existingId) : null;
  const planned = planTemplateVersionSave({
    templateId: crypto.randomUUID(),
    currentVersion: existing?.version,
  });
  const saved = await asServiceRoleWrite(context.db, async () => {
    const row = await saveBoqTemplateRow(context.db, {
      id: planned.id,
      organizationId: context.organizationId,
      officeId,
      name: input.name.trim() || existing?.name || 'תבנית',
      version: planned.version,
      chapters: { chapters: document.chapters },
      measurementRules: existing?.measurementRules ?? [],
      parentTemplateId: existing?.id ?? null,
      createdByUserId: context.userId,
    });
    if (existing) {
      await archiveBoqTemplateRow(context.db, context.organizationId, existing.id);
    }
    return row;
  });
  return mapTemplateRow(saved);
}

export async function resolveBoqTemplateDocumentForOffice(
  context: OrgContext,
  officeId: string | null | undefined,
): Promise<BoqTemplateDocument | null> {
  await assertAnyPermission(context, [PERMISSIONS.TAKEOFF_VIEW]);
  return loadBoqTemplateDocumentForOfficeDb(context.db, context.organizationId, officeId ?? null);
}

/** Export path — caller must already authorize analysis access. */
export async function loadBoqTemplateDocumentForOfficeDb(
  db: OrgContext['db'],
  organizationId: string,
  officeId: string | null,
): Promise<BoqTemplateDocument | null> {
  try {
    const rows = await listBoqTemplateRows(db, organizationId);
    const preferred = resolvePreferredBoqTemplate(
      rows.map((r) => ({ ...r, officeId: r.officeId ?? null })),
      officeId,
    );
    if (!preferred) return null;
    return parseBoqTemplateChapters(preferred.chapters);
  } catch {
    return null;
  }
}

function mapTemplateRow(row: {
  id: string;
  name: string;
  version: number;
  officeId: string | null;
  chapters: unknown;
  updatedAt: Date;
}): TakeoffBoqTemplateSummary {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    officeId: row.officeId ?? null,
    chaptersJson: row.chapters,
    updatedAtIso: row.updatedAt.toISOString(),
  };
}
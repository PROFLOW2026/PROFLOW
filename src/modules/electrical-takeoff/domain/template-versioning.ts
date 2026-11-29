/** BOQ office templates: archive instead of delete; bump version on each save (no silent overwrite). */

export type TemplateLifecycleIntent = 'create' | 'revise' | 'archive';

export function resolveTemplateLifecycleIntent(input: {
  readonly existingId?: string;
  readonly archive?: boolean;
}): TemplateLifecycleIntent {
  if (input.archive) return 'archive';
  if (input.existingId) return 'revise';
  return 'create';
}

export function nextTemplateVersion(current: number | null | undefined): number {
  if (current == null || !Number.isFinite(current) || current < 0) return 1;
  return Math.floor(current) + 1;
}

/** Stable template id with monotonic version — matches insert/upsert without clobbering history. */
export function planTemplateVersionSave(input: {
  readonly templateId: string;
  readonly currentVersion: number | null | undefined;
}): { readonly id: string; readonly version: number } {
  return { id: input.templateId, version: nextTemplateVersion(input.currentVersion) };
}
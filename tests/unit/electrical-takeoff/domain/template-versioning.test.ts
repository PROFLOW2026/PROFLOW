import { describe, expect, it } from 'vitest';

import {
  nextTemplateVersion,
  planTemplateVersionSave,
  resolveTemplateLifecycleIntent,
} from '@/modules/electrical-takeoff/domain/template-versioning';

describe('template-versioning', () => {
  it('bumps version monotonically', () => {
    expect(nextTemplateVersion(0)).toBe(1);
    expect(nextTemplateVersion(3)).toBe(4);
    expect(planTemplateVersionSave({ templateId: 't1', currentVersion: 2 })).toEqual({ id: 't1', version: 3 });
  });

  it('classifies create / revise / archive intent', () => {
    expect(resolveTemplateLifecycleIntent({})).toBe('create');
    expect(resolveTemplateLifecycleIntent({ existingId: 'x' })).toBe('revise');
    expect(resolveTemplateLifecycleIntent({ existingId: 'x', archive: true })).toBe('archive');
  });
});
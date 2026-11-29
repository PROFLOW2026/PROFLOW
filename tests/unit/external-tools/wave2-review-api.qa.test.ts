/**
 * Wave 2 Agent 10 — external professional tools review API must keep library import closed.
 */
import { describe, expect, it } from 'vitest';
import { externalReviewApi } from '@/modules/external-tools/ui/review-api';

describe('QA wave 2 — external review-api', () => {
  it('rejects createAnalysis and importOfficeLibrary (library writes closed)', async () => {
    const api = externalReviewApi('sess-wave2-qa');
    await expect(api.createAnalysis('proj', { name: 'x' })).rejects.toThrow('external_tool_library_closed');
    await expect(api.importOfficeLibrary('planner-1', ['file-1'])).rejects.toThrow('external_tool_library_closed');
    await expect(api.bulkVerifyLibrary(['e1'])).rejects.toThrow('external_tool_library_closed');
    await expect(api.assignLibraryTypes(['e1'], 'power.socket.single')).rejects.toThrow('external_tool_library_closed');
    await expect(api.deleteLibraryEntry('e1')).rejects.toThrow('external_tool_library_closed');
  });

  it('lists empty library without exposing import path', async () => {
    const api = externalReviewApi('sess-wave2-qa');
    await expect(api.listLibrary('planner-1')).resolves.toEqual([]);
  });
});
'use server';

import { revalidatePath } from 'next/cache';
import { withOrgContext } from '@/shared/auth/session';
import { saveProjectCloseSnapshot } from '@/modules/financials';
import { loadProjectCloseReport } from './load-project-close-report';

export async function saveProjectCloseSnapshotAction(projectId: string) {
  return withOrgContext(async (context) => {
    const report = await loadProjectCloseReport(context, projectId);
    const saved = await saveProjectCloseSnapshot(context, projectId, report);
    revalidatePath(`/projects/${projectId}/closeout`);
    return saved;
  });
}

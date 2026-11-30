import { handleLibraryImportWorker } from '@/modules/electrical-takeoff/routes';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(
  request: Request,
  context: { params: Promise<{ segments: string[] }> },
) {
  const segments = (await context.params).segments ?? [];
  const [organizationId, jobId, action, fileId] = segments;
  if (!organizationId || !jobId || !action) return new Response(null, { status: 404 });
  return handleLibraryImportWorker(request, organizationId, jobId, action, fileId);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ segments: string[] }> },
) {
  const segments = (await context.params).segments ?? [];
  const [organizationId, jobId, action] = segments;
  if (!organizationId || !jobId || !action) return new Response(null, { status: 404 });
  return handleLibraryImportWorker(request, organizationId, jobId, action);
}

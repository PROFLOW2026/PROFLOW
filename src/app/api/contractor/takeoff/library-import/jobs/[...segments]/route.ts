import { handleLibraryImportJobs } from '@/modules/electrical-takeoff/routes';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(
  request: Request,
  context: { params: Promise<{ segments: string[] }> },
) {
  return handleLibraryImportJobs(request, (await context.params).segments ?? []);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ segments: string[] }> },
) {
  return handleLibraryImportJobs(request, (await context.params).segments ?? []);
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ segments: string[] }> },
) {
  return handleLibraryImportJobs(request, (await context.params).segments ?? []);
}

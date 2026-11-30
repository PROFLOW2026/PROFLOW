import { handleExternalLibraryImport } from '@/modules/electrical-takeoff/routes';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  return handleExternalLibraryImport(request);
}

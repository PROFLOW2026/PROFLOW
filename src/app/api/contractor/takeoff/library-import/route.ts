import { handleExternalLibraryImport } from '@/modules/electrical-takeoff/routes';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  return handleExternalLibraryImport(request);
}

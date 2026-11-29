/**
 * Live auto-confirm writes stay off unless a non-production process
 * sets TAKEOFF_AUTO_CONFIRM to "1" or "true".
 * NODE_ENV or VERCEL_ENV "production", and full-check mode, are always off.
 * This function does not read the process environment itself.
 */
export type AutoConfirmWriteEnv = {
  readonly NODE_ENV?: string | undefined;
  readonly VERCEL_ENV?: string | undefined;
  readonly TAKEOFF_AUTO_CONFIRM?: string | undefined;
};

function isProduction(value: string | null | undefined): boolean {
  return value === 'production';
}

export function isAutoConfirmWriteEnabled(input: {
  readonly env?: AutoConfirmWriteEnv;
  readonly fullCheckMode?: boolean;
  readonly vercelEnv?: string | null;
}): boolean {
  if (
    isProduction(input.vercelEnv) ||
    isProduction(input.env?.VERCEL_ENV) ||
    isProduction(input.env?.NODE_ENV)
  ) {
    return false;
  }
  if (input.fullCheckMode === true) return false;
  const flag = input.env?.TAKEOFF_AUTO_CONFIRM;
  return flag === '1' || flag === 'true';
}

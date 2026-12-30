import type { OrgContext } from '@/shared/auth/context';

/** Organization owner role — full retroactive business correction authority. */
export function isOrganizationOwner(context: OrgContext): boolean {
  return Array.isArray(context.roleKeys) && context.roleKeys.includes('owner');
}

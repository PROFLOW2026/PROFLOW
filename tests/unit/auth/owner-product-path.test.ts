import { describe, expect, it } from 'vitest';
import { isOwnerDashboardPath, isOwnerProductPath } from '@/shared/auth/owner-product-path';

describe('owner product path', () => {
  it('treats the locale dashboard as an owner product path', () => {
    expect(isOwnerProductPath('/he-IL')).toBe(true);
    expect(isOwnerDashboardPath('/he-IL')).toBe(true);
    expect(isOwnerProductPath('/he-IL/workforce/attendance')).toBe(true);
    expect(isOwnerDashboardPath('/he-IL/workforce/attendance')).toBe(false);
  });

  it('leaves employee, contractor, auth, and demo routes outside the owner shell', () => {
    expect(isOwnerProductPath('/he-IL/employee')).toBe(false);
    expect(isOwnerProductPath('/he-IL/contractor/portal')).toBe(false);
    expect(isOwnerProductPath('/he-IL/sign-in')).toBe(false);
    expect(isOwnerProductPath('/he-IL/demo')).toBe(false);
  });
});

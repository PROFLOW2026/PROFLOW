import { describe, expect, it } from 'vitest';

import { formatRevisionQuantity } from '@/modules/electrical-takeoff/ui/revision-boq-diff-format';

describe('formatRevisionQuantity', () => {
  it('renders metres with two decimals', () => {
    expect(formatRevisionQuantity(12.3456, true)).toBe('12.35');
    expect(formatRevisionQuantity(null, true)).toBe('—');
  });

  it('keeps integer counts plain', () => {
    expect(formatRevisionQuantity(5, false)).toBe('5');
  });
});
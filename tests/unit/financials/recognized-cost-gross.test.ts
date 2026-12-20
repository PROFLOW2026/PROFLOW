import { describe, expect, it } from 'vitest';
import { money } from '@/shared/money';
import {
  addVatAddon,
  grossFromNetShare,
  grossWhenVatExists,
  vatAddonFromNetGross,
} from '@/modules/financials/domain/recognized-cost-gross';

describe('recognized cost gross display', () => {
  it('scales stored gross by the recognized net share', () => {
    expect(grossFromNetShare('50.000000', '100.000000', '118.000000', 'ILS')).toBe('59.000000');
  });

  it('does not invent VAT when the record has no gross difference', () => {
    expect(grossFromNetShare('33000.000000', '33000.000000', '33000.000000', 'ILS')).toBe(
      '33000.000000',
    );
    expect(
      vatAddonFromNetGross(money('33000.000000', 'ILS'), money('33000.000000', 'ILS')).amount,
    ).toBe('0.000000');
  });

  it('adds only the stored VAT addon onto the existing net metric', () => {
    const gross = addVatAddon(money('886885.960000', 'ILS'), money('12000.000000', 'ILS'));
    expect(gross?.amount).toBe('898885.960000');
    expect(grossWhenVatExists(money('100.000000', 'ILS'), money('100.000000', 'ILS'))).toBeUndefined();
  });
});

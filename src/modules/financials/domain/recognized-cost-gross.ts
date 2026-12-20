/**
 * Display-only GROSS for recognized NET cost.
 * Uses the record's stored net/gross. Never applies a statutory VAT rate.
 */

import {
  addMoney,
  compareMoney,
  fromNumericString,
  isZeroMoney,
  money,
  roundMoney,
  subtractMoney,
  toDecimalValue,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export function grossFromNetShare(
  recognizedNet: string,
  parentNet: string,
  parentGross: string | null | undefined,
  currency: string,
): string {
  const net = fromNumericString(recognizedNet, currency);
  if (!net) return recognizedNet;
  if (!parentGross) return roundMoney(net).amount;
  const fullNet = fromNumericString(parentNet, currency);
  const fullGross = fromNumericString(parentGross, currency);
  if (!fullNet || !fullGross || isZeroMoney(fullNet) || compareMoney(fullNet, fullGross) === 0) {
    return roundMoney(net).amount;
  }
  const gross = toDecimalValue(net).times(toDecimalValue(fullGross)).dividedBy(toDecimalValue(fullNet));
  return roundMoney(money(gross.toFixed(6), currency)).amount;
}

export function vatAddonFromNetGross(
  net: MoneyValue,
  gross: MoneyValue | null | undefined,
): MoneyValue {
  if (!gross || net.currency !== gross.currency) return zeroMoney(net.currency);
  if (compareMoney(gross, net) <= 0) return zeroMoney(net.currency);
  return roundMoney(subtractMoney(gross, net));
}

export function addVatAddon(net: MoneyValue | null, vat: MoneyValue | null | undefined): MoneyValue | null {
  if (!net) return null;
  if (!vat || vat.currency !== net.currency || isZeroMoney(vat)) return net;
  return roundMoney(addMoney(net, vat));
}

export function grossWhenVatExists(
  net: MoneyValue | null | undefined,
  gross: MoneyValue | null | undefined,
): MoneyValue | undefined {
  if (!net || !gross || net.currency !== gross.currency) return undefined;
  return compareMoney(net, gross) === 0 ? undefined : gross;
}

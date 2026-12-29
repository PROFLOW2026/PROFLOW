import {
  addMoney,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export interface RemainingCollectFromProjectInput {
  readonly currency: string;
  readonly contractNet?: MoneyValue | null;
  readonly contractGross?: MoneyValue | null;
  readonly privateAgreedNet?: MoneyValue | null;
  readonly privateAgreedGross?: MoneyValue | null;
  readonly clientCollectedNet: MoneyValue;
  readonly clientCollectedGross: MoneyValue;
  readonly privateCollectedNet?: MoneyValue | null;
  readonly privateCollectedGross?: MoneyValue | null;
}

/**
 * Lifetime remainder of full project value after actual receipts.
 * Unpaid billings, costs, and expenses are not deducted.
 */
export function remainingCollectFromProject(
  input: RemainingCollectFromProjectInput,
): { readonly net: MoneyValue; readonly gross: MoneyValue } {
  const currency = input.currency;
  const zero = zeroMoney(currency);
  const contractNet = input.contractNet ?? zero;
  const contractGross = input.contractGross ?? contractNet;
  const privateNet = input.privateAgreedNet ?? zero;
  const privateGross = input.privateAgreedGross ?? privateNet;
  const collectedNet = addMoney(
    input.clientCollectedNet,
    input.privateCollectedNet ?? zero,
  );
  const collectedGross = addMoney(
    input.clientCollectedGross,
    input.privateCollectedGross ?? zero,
  );
  return {
    net: subtractMoney(addMoney(contractNet, privateNet), collectedNet),
    gross: subtractMoney(addMoney(contractGross, privateGross), collectedGross),
  };
}

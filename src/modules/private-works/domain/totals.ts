import {
  addMoney,
  isNegativeMoney,
  isZeroMoney,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export type PrivateProfitBasis = 'contract_plus_private' | 'private_only' | 'withheld';

export interface PrivateCollectionSplit {
  readonly clientContractNet: MoneyValue | null;
  readonly privateAgreedNet: MoneyValue;
  /** Null when the main price is unknown. A missing contract uses the private agreed amount. */
  readonly internalValueNet: MoneyValue | null;
  readonly clientBilledNet: MoneyValue;
  readonly privateBilledNet: MoneyValue;
  readonly totalBilledNet: MoneyValue;
  readonly clientCollectedNet: MoneyValue;
  readonly privateCollectedNet: MoneyValue;
  readonly totalCollectedNet: MoneyValue;
  readonly clientOpenNet: MoneyValue;
  readonly privateOpenNet: MoneyValue;
  readonly totalOpenNet: MoneyValue;
  readonly clientUnbilledNet: MoneyValue | null;
  readonly privateUnbilledNet: MoneyValue;
  readonly totalUnbilledNet: MoneyValue | null;
  readonly projectCostNet: MoneyValue | null;
  readonly internalMarginNet: MoneyValue | null;
  readonly profitBasis: PrivateProfitBasis;
}

function floorAtZero(value: MoneyValue): MoneyValue {
  return isNegativeMoney(value) ? zeroMoney(value.currency) : value;
}

function sameCurrency(left: MoneyValue, right: MoneyValue): boolean {
  return left.currency.toUpperCase() === right.currency.toUpperCase();
}

/**
 * Client figures stay client-only. Totals add the private side once.
 * Unknown main price does not invent a margin. No primary contract at all
 * uses the known private agreed amount as the internal revenue basis.
 */
export function composePrivateCollectionSplit(input: {
  readonly clientContractNet: MoneyValue | null;
  readonly hasPrimaryContract: boolean;
  readonly mainPriceKnown: boolean;
  readonly privateAgreedNet: MoneyValue;
  readonly clientBilledNet: MoneyValue;
  readonly privateBilledNet: MoneyValue;
  readonly clientCollectedNet: MoneyValue;
  readonly privateCollectedNet: MoneyValue;
  readonly projectCostNet?: MoneyValue | null;
}): PrivateCollectionSplit {
  const privateAgreedNet = input.privateAgreedNet;
  const clientBilledNet = input.clientBilledNet;
  const privateBilledNet = input.privateBilledNet;
  const clientCollectedNet = input.clientCollectedNet;
  const privateCollectedNet = input.privateCollectedNet;
  const clientOpenNet = subtractMoney(clientBilledNet, clientCollectedNet);
  const privateOpenNet = subtractMoney(privateBilledNet, privateCollectedNet);
  const privateUnbilledNet = floorAtZero(subtractMoney(privateAgreedNet, privateBilledNet));
  const clientUnbilledNet =
    input.clientContractNet && sameCurrency(input.clientContractNet, clientBilledNet)
      ? floorAtZero(subtractMoney(input.clientContractNet, clientBilledNet))
      : null;

  let internalValueNet: MoneyValue | null = null;
  let profitBasis: PrivateProfitBasis = 'withheld';
  if (input.hasPrimaryContract && input.mainPriceKnown && input.clientContractNet) {
    internalValueNet = isZeroMoney(privateAgreedNet)
      ? input.clientContractNet
      : addMoney(input.clientContractNet, privateAgreedNet);
    profitBasis = 'contract_plus_private';
  } else if (!input.hasPrimaryContract && !isZeroMoney(privateAgreedNet)) {
    internalValueNet = privateAgreedNet;
    profitBasis = 'private_only';
  }

  const cost = input.projectCostNet ?? null;
  const internalMarginNet =
    internalValueNet && cost && sameCurrency(internalValueNet, cost)
      ? subtractMoney(internalValueNet, cost)
      : null;

  const totalUnbilledNet =
    clientUnbilledNet == null
      ? isZeroMoney(privateUnbilledNet)
        ? null
        : privateUnbilledNet
      : addMoney(clientUnbilledNet, privateUnbilledNet);

  return {
    clientContractNet: input.clientContractNet,
    privateAgreedNet,
    internalValueNet,
    clientBilledNet,
    privateBilledNet,
    totalBilledNet: addMoney(clientBilledNet, privateBilledNet),
    clientCollectedNet,
    privateCollectedNet,
    totalCollectedNet: addMoney(clientCollectedNet, privateCollectedNet),
    clientOpenNet,
    privateOpenNet,
    totalOpenNet: addMoney(clientOpenNet, privateOpenNet),
    clientUnbilledNet,
    privateUnbilledNet,
    totalUnbilledNet,
    projectCostNet: cost,
    internalMarginNet,
    profitBasis,
  };
}

export function emptyPrivateMoney(currency: string): MoneyValue {
  return zeroMoney(currency);
}

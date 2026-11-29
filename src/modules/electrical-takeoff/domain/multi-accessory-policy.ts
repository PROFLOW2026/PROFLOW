export function isMultiAccessoryUnresolved(input: {
  readonly innerLeafCount: number | null | undefined;
  readonly officeSplitRuleVerified: boolean;
}): boolean {
  const leaves = input.innerLeafCount ?? 0;
  if (leaves <= 1) return false;
  return !input.officeSplitRuleVerified;
}

export function approvedQuantityForMultiAccessory(input: {
  readonly innerLeafCount: number | null | undefined;
  readonly officeSplitRuleVerified: boolean;
  readonly splitQuantities?: readonly number[];
}): { readonly allowed: boolean; readonly quantity: number | null } {
  if (!isMultiAccessoryUnresolved(input)) {
    if ((input.innerLeafCount ?? 0) > 1 && input.officeSplitRuleVerified && input.splitQuantities) {
      return { allowed: true, quantity: input.splitQuantities.reduce((a, b) => a + b, 0) };
    }
    return { allowed: true, quantity: 1 };
  }
  return { allowed: false, quantity: null };
}

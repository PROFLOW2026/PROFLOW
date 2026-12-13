import type { MoneyValue } from '@/shared/money';
import type { PrivateWorkStatus } from './money';

export interface PrivateWorkBillView {
  readonly id: string;
  readonly reference: string | null;
  readonly issueDate: string;
  readonly status: string;
  readonly kind: string;
  readonly net: MoneyValue;
  readonly open: MoneyValue;
}

export interface PrivateWorkLaborView {
  readonly linkId: string;
  readonly employeeName: string;
  readonly workDate: string;
  readonly linkedHours: string;
  readonly costAvailable: boolean;
  readonly cost: MoneyValue | null;
  readonly inactiveReason: string | null;
}

export interface PrivateWorkLaborCandidate {
  readonly timeEntryId: string;
  readonly employeeName: string;
  readonly workDate: string;
  readonly recordedHours: string;
  readonly remainingHours: string;
  readonly costAvailable: boolean;
}

export interface PrivateWorkCostView {
  readonly linkId: string;
  readonly sourceKind: 'expense' | 'ap_bill';
  readonly label: string;
  readonly amount: MoneyValue;
  readonly counts: boolean;
  readonly note: string | null;
}

export interface PrivateWorkCostCandidate {
  readonly sourceKind: 'expense' | 'ap_bill';
  readonly sourceId: string;
  readonly label: string;
  readonly remaining: string;
  readonly currency: string;
}

export interface PrivateWorkCard {
  readonly id: string;
  readonly label: string;
  readonly status: PrivateWorkStatus;
  readonly phone: string | null;
  readonly email: string | null;
  readonly notes: string | null;
  readonly currency: string;
  readonly vatMode: 'exclusive' | 'inclusive' | 'zero';
  readonly agreed: MoneyValue;
  readonly billed: MoneyValue;
  readonly collected: MoneyValue;
  readonly open: MoneyValue;
  readonly unbilled: MoneyValue;
  readonly countsInInternalValue: boolean;
  readonly bills: readonly PrivateWorkBillView[];
  readonly labor: readonly PrivateWorkLaborView[];
  readonly laborCandidates: readonly PrivateWorkLaborCandidate[];
  readonly costs: readonly PrivateWorkCostView[];
  readonly costCandidates: readonly PrivateWorkCostCandidate[];
}

export interface PrivateWorksScreen {
  readonly unavailable: boolean;
  readonly currency: string;
  readonly canManage: boolean;
  readonly works: readonly PrivateWorkCard[];
}

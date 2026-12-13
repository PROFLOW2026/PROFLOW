import type { BusinessDate } from '@/shared/dates';
import type { MoneyValue } from '@/shared/money';

export type BillingRecordStatus = 'draft' | 'finalized' | 'void';
export type BillingKind = 'invoice' | 'credit_note' | 'advance' | 'retention_release';
export type PaymentRecordStatus = 'recorded' | 'void';

/** Derived collection state - never stored (doc 04 §9). */
export type CollectionStatus = 'open' | 'partial' | 'paid' | 'overdue';

export interface TaxSnapshot {
  readonly subtotalAmount: string;
  readonly taxAmount: string | null;
  readonly totalAmount: string;
  readonly currency: string;
  readonly capturedAt: string;
  readonly vatMode?: 'inclusive' | 'exclusive' | 'zero';
  readonly vatRatePercent?: number | null;
}

export interface CustomerSnapshot {
  readonly name: string;
  readonly companyNumber: string | null;
  readonly externalIdentifier: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly address: string | null;
  readonly city: string | null;
  readonly postalCode: string | null;
  readonly noVat: boolean;
}

export interface BillingLineRecord {
  readonly id: string;
  readonly description: string;
  readonly lineTotal: MoneyValue;
  readonly changeOrderId: string | null;
  readonly sortOrder: number;
}

export interface PaymentSummary {
  readonly id: string;
  readonly amount: MoneyValue;
  readonly paymentDate: BusinessDate;
  readonly method: string | null;
  readonly reference: string | null;
  readonly status: PaymentRecordStatus;
  readonly notes: string | null;
}

/** Payment applied to a billing record - for AR history, not a separate ledger. */
export interface PaymentApplicationRow {
  readonly id: string;
  readonly paymentId: string;
  readonly billingRecordId: string;
  readonly billingReference: string | null;
  readonly billingKind: BillingKind;
  readonly billingStatus: BillingRecordStatus;
  readonly billingSubtotalAmount: MoneyValue | null;
  readonly billingTaxAmount: MoneyValue | null;
  readonly billingTotalAmount: MoneyValue | null;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly clientName: string | null;
  readonly paymentAmountBasis: 'gross' | 'net' | null;
  readonly amount: MoneyValue;
  readonly paymentDate: BusinessDate;
  readonly method: string | null;
  readonly reference: string | null;
  readonly status: PaymentRecordStatus;
  readonly notes: string | null;
}

/** Cash on account — recorded payment with unallocated remainder. */
export interface UnallocatedPaymentRow {
  readonly id: string;
  readonly clientId: string;
  readonly clientName: string | null;
  readonly amount: MoneyValue;
  readonly appliedAmount: MoneyValue;
  readonly unallocatedAmount: MoneyValue;
  readonly paymentDate: BusinessDate;
  readonly method: string | null;
  readonly reference: string | null;
  readonly status: PaymentRecordStatus;
  readonly notes: string | null;
}

export interface PaymentApplicationFilters {
  readonly projectId?: string;
  readonly clientId?: string;
  readonly paymentFrom?: BusinessDate;
  readonly paymentTo?: BusinessDate;
  readonly limit?: number;
  readonly offset?: number;
  readonly includeVoided?: boolean;
}

export interface BillingRecordSummary {
  readonly id: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly contractId?: string | null;
  readonly contractName?: string | null;
  /** Billing stamp, else the project's client. */
  readonly clientId?: string | null;
  /** Customer name from snapshot or client directory (F08 year book). */
  readonly clientName?: string | null;
  readonly reference: string | null;
  readonly issueDate: BusinessDate;
  readonly dueDate: BusinessDate | null;
  readonly status: BillingRecordStatus;
  readonly kind: BillingKind;
  readonly totalAmount: MoneyValue;
  readonly paidAmount: MoneyValue;
  /** GROSS cash collected — secondary display. */
  readonly paidGrossAmount?: MoneyValue;
  readonly outstandingAmount: MoneyValue;
  /** GROSS AR remaining — secondary display. */
  readonly outstandingGrossAmount?: MoneyValue;
  /** NET / before VAT — same currency as total. */
  readonly subtotalAmount?: MoneyValue;
  /** VAT portion; null/zero means no VAT on this billing. */
  readonly taxAmount?: MoneyValue | null;
  /** Original holdback - cash timing, not a second invoiced amount. */
  readonly retentionAmount?: MoneyValue;
  /** Still held; reduces receivable-now only. */
  readonly retentionHeldRemaining?: MoneyValue;
  readonly collectionStatus: CollectionStatus | null;
}

export interface BillingRecordDetail extends BillingRecordSummary {
  readonly clientId: string | null;
  readonly subtotalAmount: MoneyValue;
  readonly taxAmount: MoneyValue | null;
  readonly vatMode: string | null;
  readonly taxSnapshot: TaxSnapshot | null;
  readonly customerSnapshot: CustomerSnapshot | null;
  readonly finalizedAt: Date | null;
  readonly voidedAt: Date | null;
  readonly voidsBillingRecordId: string | null;
  readonly externalDocumentId: string | null;
  readonly notes: string | null;
  /** Last contact about this receivable. Not a financial date. */
  readonly collectionContactedAt: BusinessDate | null;
  /** Next collection follow-up. Not the invoice due date. */
  readonly collectionNextFollowUpAt: BusinessDate | null;
  /** Customer promised payment date. Does not move dueDate. */
  readonly collectionPromiseToPayDate: BusinessDate | null;
  /** Short collection note. Not a financial adjustment. */
  readonly collectionNote: string | null;
  readonly lines: readonly BillingLineRecord[];
  readonly payments: readonly PaymentSummary[];
  /** Present when the row was loaded with its source. Private bills stay off the project client. */
  readonly sourceKind?: string | null;
  readonly sourceId?: string | null;
}

export interface UnbilledChangeOrder {
  readonly id: string;
  readonly reference: string | null;
  readonly direction: 'addition' | 'reduction';
  readonly amount: MoneyValue;
  readonly effectiveDate: BusinessDate;
}

/** Billing coverage for a specific approved change order. */
export interface ChangeOrderBillingStatus {
  /** Sum of billing_lines that reference this change (non-void records only). */
  readonly totalBilledAmount: MoneyValue | null;
  /** Number of distinct billing records that include a line for this change. */
  readonly billedCount: number;
}

export type BillingListFilter = 'all' | 'paid' | 'outstanding' | 'overdue' | 'mismatch';

export interface BillingListFilters {
  readonly filter?: BillingListFilter;
  readonly projectId?: string;
  /** Billing stamped with this client, or billed on a project linked to this client. */
  readonly clientId?: string;
  readonly contractId?: string;
  readonly limit?: number;
  readonly offset?: number;
  /** Filter by billing record issueDate (inclusive). Date string YYYY-MM-DD. */
  readonly fromDate?: string | null;
  readonly toDate?: string | null;
}

export interface ProjectOption {
  readonly id: string;
  readonly name: string;
  readonly currency: string | null;
  readonly clientId: string | null;
}

export interface BillingContractOption {
  readonly id: string;
  readonly projectId: string;
  readonly name: string | null;
  readonly contractNumber: string | null;
  readonly isPrimary: boolean;
}

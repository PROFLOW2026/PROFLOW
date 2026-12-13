/** Public API of the billing module (doc 76 §3). */
export { createBillingRecord } from './application/create-billing-record';
export { createBillingRecordWithPermission } from './application/create-billing-record';
export { updateBillingRecord } from './application/update-billing-record';
export { editFinalizedBillingRecord } from './application/edit-finalized-billing-record';
export { listSimilarBillingRecords } from './application/find-similar-billing-records';
export { updateRecordedCustomerPaymentDate } from './application/update-recorded-customer-payment-date';
export { correctRecordedCustomerPayment } from './application/correct-recorded-customer-payment';
export { updateBillingCollectionFollowUp } from './application/update-collection-follow-up';
export {
  finalizeBillingRecord,
  finalizeBillingRecordWithPermission,
} from './application/finalize-billing-record';
export { voidBillingRecord } from './application/void-billing-record';
export { createBillingAdjustment } from './application/create-billing-adjustment';
export { insertPrivateWorkInvoiceDraft } from './application/create-private-work-invoice';
export { listBillingRecords } from './application/list-billing-records';
export { getBillingRecord } from './application/get-billing-record';
export { recordPayment } from './application/record-payment';
export { recordCustomerPayment } from './application/record-customer-payment';
export { allocateCustomerPayment } from './application/allocate-customer-payment';
export { voidPayment } from './application/void-payment';
export { restorePayment } from './application/restore-payment';
export { listUnallocatedPayments } from './application/list-unallocated-payments';
export { getProjectBillingPosition } from './application/get-project-billing-position';
export { loadProjectBillingTabPayload } from './application/load-project-billing-tab';
export {
  listUnbilledChangeOrders,
  listProjectBillingRecords,
  listBillingProjectOptions,
  listBillingContractOptionsForOrg,
} from './application/project-billing';

export { getOrganizationReceivablesAging } from './application/get-receivables-aging';
export { getOrganizationReceivablesSummary } from './application/get-receivables-summary';
export { listPaymentApplications } from './application/list-payment-applications';
export { computeReceivablesAging } from './domain/aging';
export { computeReceivablesSummary } from './domain/receivables-summary';
export { computeClientReceivablesSnapshot } from './domain/client-receivables';
export type { AgingBucket, AgingBucketKey, ReceivablesAging } from './domain/aging';
export type { ReceivablesSummary } from './domain/receivables-summary';
export type { ClientReceivablesSnapshot } from './domain/client-receivables';

export {
  aggregateBillingPosition,
  aggregateBillingPositionInCurrency,
  aggregateRevenuePosition,
  aggregateRevenuePositionInCurrency,
  computeOutstanding,
  deriveCollectionStatus,
  matchesListFilter,
  billingNetToGrossRatio,
  recordOutstanding,
  resolveBillingGrossAmount,
  signedBillingAmount,
  sumInvoicedAmounts,
  sumNetPaidAmountsForRecord,
  sumPaidAmounts,
  sumPaidAmountsForRecord,
} from './domain/outstanding';
export {
  resolvePaymentTriplet,
  sumPaymentTripletsForRecord,
  computeRecordRevenuePosition,
  type PaymentAmountBasis,
  type RevenuePosition,
  type RevenueTriplet,
} from './domain/revenue-position';
export { recordStatusShape } from './domain/lifecycle';
export {
  assertCustomerPaymentApplicationsValid,
  assertAdditionalCustomerPaymentApplicationsValid,
  computeCustomerPaymentUnapplied,
  computeInvoiceRemainingOutstanding,
} from './domain/payment-applications';

export type {
  BillingRecordDetail,
  BillingRecordSummary,
  BillingListFilter,
  BillingListFilters,
  BillingRecordStatus,
  BillingKind,
  CollectionStatus,
  PaymentSummary,
  PaymentApplicationRow,
  PaymentApplicationFilters,
  UnallocatedPaymentRow,
  UnbilledChangeOrder,
  ProjectOption,
  BillingContractOption,
} from './domain/types';

export {
  createBillingRecordSchema,
  updateBillingRecordSchema,
  createPaymentSchema,
  recordCustomerPaymentSchema,
  allocateCustomerPaymentSchema,
  listBillingRecordsSchema,
  listPaymentApplicationsSchema,
  createAdjustmentSchema,
  updateCollectionFollowUpSchema,
  billingRecordIdSchema,
  paymentIdSchema,
} from './validation/schemas';
export type {
  CreateBillingRecordInput,
  UpdateBillingRecordInput,
  CreatePaymentInput,
  RecordCustomerPaymentInput,
  AllocateCustomerPaymentInput,
  ListBillingRecordsInput,
  ListPaymentApplicationsInput,
  CreateAdjustmentInput,
  UpdateCollectionFollowUpInput,
} from './validation/schemas';

/** Cross-module billing amount rows for safe portal outstanding (not payment write). */
export { listProjectBillingAmountRows } from './data/billing.repository';
export {
  getChangeOrderBilledTotal,
  getMismatchBillingRecordIds,
  type ChangeOrderBilledTotal,
} from './data/billing.repository';
export {
  findPaymentById,
  listPaidAmountRowsByBillingRecordIds,
  sumUnallocatedReceiptAmounts,
} from './data/payments.repository';

export type { ChangeOrderBillingStatus } from './domain/types';

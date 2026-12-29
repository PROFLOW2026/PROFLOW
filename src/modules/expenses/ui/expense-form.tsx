'use client';

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { MainAppFormGrid, mainAppFieldSpan } from '@/components/patterns/main-app';
import { Button } from '@/components/ui/button';
import { ContextualInfo } from '@/components/ui/contextual-info';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { ExpensePaymentStructureFields } from './expense-payment-structure-fields';
import { MoneyInput } from '@/components/patterns/money-input';
import { computeTaxAmountBreakdown } from '@/modules/tax/domain/amounts';
import { addMoney } from '@/shared/money';
import type {
  AllocationMethod,
  AllocationScheduleMode,
  CategoryPeriodBehavior,
  CostCategoryRow,
  CostFamily,
  InventoryItemOption,
  ProjectOption,
  RecurrenceCadence,
  VendorOption,
  PaymentTermOption,
  WorkPackageOption,
} from '@/modules/expenses/domain/types';
import { isWeightAllocationMethod } from '@/modules/expenses/domain/types';
import { scheduleModeFromCategoryPeriodBehavior } from '@/modules/expenses/domain/allocation-schedule';
import { INTERNAL_EMPLOYEE_PAYROLL_CATEGORY_KEY } from '@/modules/financials/domain/labor-expense-integrity';
import { isDeprecatedForNewTransactionEntry } from '@/modules/financials/domain/economic-classification';
import { displayCostCategoryName } from '@/modules/expenses/domain/cost-category-display';
import { formatMoney } from '@/shared/money/format';
import { money } from '@/shared/money/money';
import { rtlFlipClassName } from '@/shared/i18n/ltr-island';
import { Link } from '@/shared/i18n/navigation';
import { AllocationEditor, type AllocationDraft } from './allocation-editor';
import { VendorSelector } from './vendor-selector';
import { PaymentMethodPicker } from './payment-method-picker';
import type { PaymentInstrumentRow } from '@/modules/payment-instruments/domain/types';
import { isPaymentMethodKey } from '../domain/payment-method';
import type { ApBillOverlapCandidate } from '@/modules/financials/domain/expense-ap-overlap';
import { findSimilarOpenApBillsForExpense } from '@/modules/financials/domain/expense-ap-overlap';
import { ExpenseApOverlapWarning } from '@/modules/financials/ui/expense-ap-overlap-warning';
import { ExpenseVatModeSelector } from './expense-vat-mode-selector';
import type { ExpenseVatMode } from '../domain/vat-mode';
import { resolveExpenseVatMode } from '../domain/vat-mode';
import type { SupplierBillReferenceRow } from '../domain/supplier-cost-guidance';
import { SupplierCostGuidance } from './supplier-cost-guidance';
import { normalizeExpenseFormError } from './expense-form-preservation';
import {
  type CostDestinationMode,
  resolveRestoredSingleProjectId,
  shouldConfirmLeavingSingleProject,
} from '@/modules/expenses/domain/expense-cost-destination-state';
import { ExpenseDestinationChangeConfirmDialog } from './expense-destination-change-confirm-dialog';

const OVERHEAD_VALUE = '__overhead__';
const NONE_VALUE = '__none__';
const MANUAL_DRIVER = '__manual__';

type ExpenseDestination = 'project' | 'general' | 'inventory' | 'asset';

const COST_FAMILY_ORDER: readonly CostFamily[] = [
  'direct_project',
  'shared',
  'business_overhead',
  'asset_capital',
];

const WEIGHT_METHODS: readonly AllocationMethod[] = [
  'contract_weight',
  'labor_hours_weight',
  'direct_cost_weight',
  'equal_split',
];

function resolveInitialDestination(initialValues?: Partial<ExpenseFormValues>): ExpenseDestination {
  if (initialValues?.inventoryStockPurchase) return 'inventory';
  if (initialValues?.costFamily === 'asset_capital') return 'asset';
  if (initialValues?.projectId) return 'project';
  if (initialValues?.targeting && initialValues.targeting !== OVERHEAD_VALUE && initialValues.targeting !== NONE_VALUE) {
    return 'project';
  }
  return 'general';
}

function resolveInitialCostDestination(
  initialValues?: Partial<ExpenseFormValues>,
): CostDestinationMode {
  if (initialValues?.projectId) return 'project_single';
  const intent = initialValues?.allocationIntent ?? 'auto_pool';
  const hasProjectLines = (initialValues?.allocations ?? []).some(
    (line) => line.targetType === 'project' && Boolean(line.projectId),
  );
  if (intent === 'project_allocate' && hasProjectLines) return 'project_multi';
  if (intent === 'company_only') return 'company_only';
  if (intent === 'auto_pool') return 'auto_pool';
  if (intent === 'project_allocate') return 'project_multi';
  return 'auto_pool';
}

function serializeAllocationsForSubmit(allocations: AllocationDraft[]): string {
  const lines = allocations
    .filter((line) => line.targetType !== 'project' || Boolean(line.projectId))
    .map((line) => ({
      targetType: line.targetType,
      projectId: line.projectId || null,
      workPackageId: line.workPackageId || null,
      costCategoryId: line.costCategoryId || null,
      method: line.method,
      amount: line.amount.trim() === '' ? null : line.amount,
      percent: line.percent.trim() === '' ? null : line.percent,
      notes: line.notes.trim() === '' ? null : line.notes,
      sortOrder: line.sortOrder,
      ...(line.amountBasis ? { amountBasis: line.amountBasis } : {}),
    }));
  return JSON.stringify(lines);
}

function hasAdvancedInitialValues(initialValues?: Partial<ExpenseFormValues>): boolean {
  if (!initialValues) return false;
  return Boolean(
    initialValues.vendorId ||
      initialValues.allocations?.length ||
      initialValues.taxAmount ||
      initialValues.netAmount ||
      initialValues.notes ||
      initialValues.paymentMethod ||
      initialValues.workPackageId ||
      (Number(initialValues.installmentCount) > 1) ||
      initialValues.inventoryStockPurchase ||
      initialValues.costFamily === 'asset_capital' ||
      (initialValues.recurrenceCadence && initialValues.recurrenceCadence !== 'one_time') ||
      initialValues.allocationDriverMethod,
  );
}

export interface ExpenseFormValues {
  amount: string;
  currency: string;
  description: string;
  expenseDate: string;
  supplierName: string;
  vendorId: string;
  targeting: string;
  projectId: string;
  workPackageId: string;
  costFamily: CostFamily | '';
  costCategoryId: string;
  /** @deprecated Use vatMode */
  amountIncludesTax?: boolean;
  vatMode?: ExpenseVatMode;
  netAmount: string;
  taxAmount: string;
  paymentMethod: string;
  paymentInstrumentId: string;
  markPaid: boolean;
  paidAt: string;
  notes: string;
  recurrenceCadence: RecurrenceCadence;
  recurrenceCustomLabel: string;
  allocations: AllocationDraft[];
  allocationDriverMethod: AllocationMethod | '';
  allocationPeriodStart: string;
  allocationPeriodEnd: string;
  allocationScheduleMode: AllocationScheduleMode | '';
  installmentCount: string;
  installmentStartDate: string;
  paymentTermId: string;
  dueDate: string;
  automaticInstallmentPayment: boolean;
  cashInstallmentSchedule?: {
    readonly lines?: readonly { readonly dueDate: string; readonly amount: string }[];
  } | null;
  installmentsPaidCount?: number;
  inventoryStockPurchase: boolean;
  inventoryItemId: string;
  inventoryPurchaseQty: string;
  allocationIntent: 'project_allocate' | 'auto_pool' | 'company_only';
}

export interface ExpenseFormProps {
  readonly mode: 'create' | 'edit';
  readonly defaultCurrency: string;
  readonly initialValues?: Partial<ExpenseFormValues>;
  readonly projects: readonly ProjectOption[];
  readonly categories: readonly CostCategoryRow[];
  readonly workPackages: readonly WorkPackageOption[];
  readonly vendors?: readonly VendorOption[];
  readonly paymentTerms?: readonly PaymentTermOption[];
  /** When provided, enables inventory stock purchase advanced capture. */
  readonly inventoryItems?: readonly InventoryItemOption[];
  /**
   * Org default percentage tax rate for live נטו / מע״מ / סה״כ preview.
   * From resolveApplicableDefaultTax - never a hardcoded Israeli rate.
   */
  readonly taxRatePercent?: string | null;
  readonly readOnly?: boolean;
  /** Paid expenses keep their payment record. Corrections happen on the payment panel. */
  readonly recordedPayment?: boolean;
  readonly onProjectChange?: (projectId: string) => void;
  readonly error?: string | null;
  readonly fieldErrors?: Record<string, string>;
  readonly children?: React.ReactNode;
  /** Open AP bills for duplicate-capture warnings on create. */
  readonly apBillOverlapCandidates?: readonly ApBillOverlapCandidate[];
  /**
   * Non-void vendor bills used to warn when the description matches an invoice
   * reference. Falls back to overlap candidates when omitted.
   */
  readonly supplierBillReferences?: readonly SupplierBillReferenceRow[];
  /** Saved org credit cards (optional). */
  readonly paymentInstruments?: readonly PaymentInstrumentRow[];
  /** Org-local today for default paid date. */
  readonly defaultToday?: string;
  readonly onAmountChange?: (amount: string) => void;
  readonly onExpenseDateChange?: (expenseDate: string) => void;
}

export function ExpenseForm({
  mode,
  defaultCurrency,
  initialValues,
  projects,
  categories,
  workPackages,
  vendors = [],
  paymentTerms = [],
  inventoryItems = [],
  taxRatePercent = null,
  readOnly = false,
  recordedPayment = false,
  onProjectChange,
  error,
  fieldErrors = {},
  children,
  apBillOverlapCandidates = [],
  supplierBillReferences,
  paymentInstruments = [],
  defaultToday = '',
  onAmountChange,
  onExpenseDateChange,
}: ExpenseFormProps) {
  const t = useTranslations('expenses');
  const tCommon = useTranslations('common');
  const locale = useLocale();

  const initialDestination = resolveInitialDestination(initialValues);
  const [showAdvancedOptions, setShowAdvancedOptions] = React.useState(
    () => hasAdvancedInitialValues(initialValues) || initialDestination === 'inventory' || initialDestination === 'asset',
  );

  const [amount, setAmount] = React.useState(initialValues?.amount ?? '');
  const [currency] = React.useState(initialValues?.currency ?? defaultCurrency);
  const [description, setDescription] = React.useState(initialValues?.description ?? '');
  const [expenseDate, setExpenseDate] = React.useState(initialValues?.expenseDate ?? '');
  const [supplierName, setSupplierName] = React.useState(initialValues?.supplierName ?? '');
  const [vendorId, setVendorId] = React.useState(initialValues?.vendorId ?? '');
  const [targeting, setTargeting] = React.useState(() => {
    if (initialValues?.projectId) return initialValues.projectId;
    if (initialValues?.targeting === OVERHEAD_VALUE || initialValues?.targeting === NONE_VALUE) {
      return OVERHEAD_VALUE;
    }
    if (initialValues?.targeting && initialValues.targeting !== NONE_VALUE) {
      return initialValues.targeting;
    }
    return OVERHEAD_VALUE;
  });
  const [destination, setDestination] = React.useState<ExpenseDestination>(() => initialDestination);
  const [workPackageId, setWorkPackageId] = React.useState(initialValues?.workPackageId ?? '');
  const [costFamily, setCostFamily] = React.useState<CostFamily | ''>(
    initialValues?.costFamily ?? (initialValues?.projectId ? 'direct_project' : ''),
  );
  const [costCategoryId, setCostCategoryId] = React.useState(() => {
    const id = initialValues?.costCategoryId ?? '';
    if (!id) return '';
    const category = categories.find((item) => item.id === id);
    if (!category) return '';
    const mode = resolveInitialCostDestination(initialValues);
    const stockPurchase = Boolean(initialValues?.inventoryStockPurchase);
    if (mode === 'project_single' && category.family !== 'direct_project') return '';
    if (
      mode !== 'project_single' &&
      mode !== 'project_multi' &&
      category.family === 'direct_project' &&
      !stockPurchase
    ) {
      return '';
    }
    return id;
  });
  const [vatMode, setVatMode] = React.useState<ExpenseVatMode>(() =>
    resolveExpenseVatMode({
      vatMode: initialValues?.vatMode,
      amountIncludesTax: initialValues?.amountIncludesTax,
      forCreate: mode === 'create',
    }),
  );
  const [netAmount, setNetAmount] = React.useState(initialValues?.netAmount ?? '');
  const [taxAmount, setTaxAmount] = React.useState(initialValues?.taxAmount ?? '');
  const [paymentMethod, setPaymentMethod] = React.useState(() => {
    const raw = initialValues?.paymentMethod ?? '';
    return isPaymentMethodKey(raw) ? raw : raw ? 'other' : '';
  });
  const [paymentMethodOther, setPaymentMethodOther] = React.useState(() => {
    const raw = initialValues?.paymentMethod ?? '';
    return raw && !isPaymentMethodKey(raw) ? raw : '';
  });
  const [paymentInstrumentId, setPaymentInstrumentId] = React.useState(
    initialValues?.paymentInstrumentId ?? '',
  );
  const [markPaid, setMarkPaid] = React.useState(Boolean(initialValues?.markPaid));
  const [paidAt, setPaidAt] = React.useState(initialValues?.paidAt ?? defaultToday);
  const [notes, setNotes] = React.useState(initialValues?.notes ?? '');
  const [recurrenceCadence, setRecurrenceCadence] = React.useState<RecurrenceCadence>(
    initialValues?.recurrenceCadence ?? 'one_time',
  );
  const [recurrenceCustomLabel] = React.useState(initialValues?.recurrenceCustomLabel ?? '');
  const [allocations, setAllocations] = React.useState<AllocationDraft[]>(initialValues?.allocations ?? []);
  const [allocationDriverMethod, setAllocationDriverMethod] = React.useState<AllocationMethod | ''>(
    initialValues?.allocationDriverMethod ?? '',
  );
  const [allocationPeriodStart, setAllocationPeriodStart] = React.useState(
    initialValues?.allocationPeriodStart ?? '',
  );
  const [allocationPeriodEnd, setAllocationPeriodEnd] = React.useState(
    initialValues?.allocationPeriodEnd ?? '',
  );
  const [allocationScheduleMode, setAllocationScheduleMode] = React.useState<AllocationScheduleMode | ''>(
    initialValues?.allocationScheduleMode ?? '',
  );
  const [installmentCount] = React.useState(
    initialValues?.installmentCount?.trim() ? initialValues.installmentCount : '1',
  );
  const [installmentStartDate] = React.useState(
    initialValues?.installmentStartDate ?? initialValues?.expenseDate ?? '',
  );
  const [cashInstallmentSchedule] = React.useState(initialValues?.cashInstallmentSchedule ?? null);
  const [paymentStructure, setPaymentStructure] = React.useState<'single' | 'installments'>(
    () =>
      (initialValues?.cashInstallmentSchedule?.lines?.length ?? 0) > 1 ||
      Number(initialValues?.installmentCount) > 1
        ? 'installments'
        : 'single',
  );
  const [paymentTermId, setPaymentTermId] = React.useState(initialValues?.paymentTermId ?? '');
  const [dueDate, setDueDate] = React.useState(initialValues?.dueDate ?? '');
  const [automaticInstallmentPayment, setAutomaticInstallmentPayment] = React.useState(
    Boolean(initialValues?.automaticInstallmentPayment),
  );
  const [inventoryStockPurchase, setInventoryStockPurchase] = React.useState(
    Boolean(initialValues?.inventoryStockPurchase),
  );
  const [inventoryItemId, setInventoryItemId] = React.useState(initialValues?.inventoryItemId ?? '');
  const [inventoryPurchaseQty, setInventoryPurchaseQty] = React.useState(
    initialValues?.inventoryPurchaseQty ?? '',
  );
  const [policyOverridden, setPolicyOverridden] = React.useState(false);
  const [allocationIntent, setAllocationIntent] = React.useState<
    ExpenseFormValues['allocationIntent']
  >(
    initialValues?.projectId
      ? 'project_allocate'
      : (initialValues?.allocationIntent ?? 'auto_pool'),
  );
  const [costDestinationMode, setCostDestinationMode] = React.useState<CostDestinationMode>(() =>
    resolveInitialCostDestination(initialValues),
  );
  const [rememberedSingleProjectId, setRememberedSingleProjectId] = React.useState(() => {
    const initial = initialValues?.projectId?.trim();
    return initial ?? '';
  });
  const [pendingDestinationMode, setPendingDestinationMode] =
    React.useState<CostDestinationMode | null>(null);
  const [destinationConfirmOpen, setDestinationConfirmOpen] = React.useState(false);

  const projectIds = React.useMemo(() => projects.map((project) => project.id), [projects]);

  const isProjectDestinationMode = costDestinationMode === 'project_single';
  const isProjectRouteMode =
    costDestinationMode === 'project_single' || costDestinationMode === 'project_multi';
  const isOverhead = !isProjectDestinationMode;
  const submitCostFamily: CostFamily | '' = isProjectRouteMode ? 'direct_project' : costFamily;
  const displayError = normalizeExpenseFormError(error);
  const projectId =
    isProjectDestinationMode && targeting !== OVERHEAD_VALUE && targeting !== NONE_VALUE
      ? targeting
      : '';

  const usesAutomaticDriver =
    Boolean(allocationDriverMethod) && isWeightAllocationMethod(allocationDriverMethod as AllocationMethod);
  const hasProjectAllocation = allocations.some(
    (line) => line.targetType === 'project' && Boolean(line.projectId),
  );
  const showMultiProjectAllocation = costDestinationMode === 'project_multi';
  const includeManualAllocations =
    showMultiProjectAllocation ||
    (isOverhead && allocationIntent === 'project_allocate' && !usesAutomaticDriver);
  const selectedCategory = costCategoryId
    ? categories.find((category) => category.id === costCategoryId) ?? null
    : null;
  const showAllocationControls =
    showAdvancedOptions &&
    isOverhead &&
    allocationIntent === 'project_allocate' &&
    !showMultiProjectAllocation;
  const showSharedAllocationWarning =
    (showMultiProjectAllocation || showAllocationControls) &&
    selectedCategory?.family === 'shared' &&
    !hasProjectAllocation &&
    !usesAutomaticDriver;
  const showGeneralIntentHint =
    !isProjectDestinationMode &&
    (costDestinationMode === 'company_only' || costDestinationMode === 'auto_pool');

  const isInternalPayrollCategory =
    selectedCategory?.key.trim().toLowerCase() === INTERNAL_EMPLOYEE_PAYROLL_CATEGORY_KEY;

  const selectedVendorName = vendorId
    ? vendors.find((vendor) => vendor.id === vendorId)?.name ?? supplierName
    : supplierName;

  const hasManualTaxOverride = Boolean(netAmount.trim() || taxAmount.trim());

  const taxPreview = React.useMemo(() => {
    if (hasManualTaxOverride) return null;
    const entered = amount.trim();
    if (!entered) return null;
    try {
      if (vatMode === 'zero') {
        const enteredAmount = money(amount.trim(), currency);
        return {
          net: formatMoney(enteredAmount, locale, { currencyDisplay: 'narrowSymbol' }),
          tax: formatMoney(money('0', currency), locale, { currencyDisplay: 'narrowSymbol' }),
          gross: formatMoney(enteredAmount, locale, { currencyDisplay: 'narrowSymbol' }),
          netAmountRaw: enteredAmount.amount,
          grossAmountRaw: enteredAmount.amount,
        };
      }
      const amountIncludesTax = vatMode === 'inclusive';
      const resolved =
        taxRatePercent && taxRatePercent.trim() !== ''
          ? ({ method: 'percentage' as const, ratePercent: taxRatePercent })
          : null;
      if (amountIncludesTax && !resolved) return null;
      const breakdown = computeTaxAmountBreakdown({
        enteredAmount: entered,
        currency,
        amountIncludesTax,
        resolved,
      });
      return {
        net: formatMoney(breakdown.net, locale, { currencyDisplay: 'narrowSymbol' }),
        tax: formatMoney(breakdown.tax, locale, { currencyDisplay: 'narrowSymbol' }),
        gross: formatMoney(breakdown.gross, locale, { currencyDisplay: 'narrowSymbol' }),
        netAmountRaw: breakdown.net.amount,
        grossAmountRaw: breakdown.gross.amount,
      };
    } catch {
      return null;
    }
  }, [amount, currency, hasManualTaxOverride, vatMode, locale, taxRatePercent]);

  const payableGrossAmount = React.useMemo(() => {
    if (taxPreview?.grossAmountRaw) return taxPreview.grossAmountRaw;
    try {
      if (netAmount.trim() && taxAmount.trim()) {
        return addMoney(money(netAmount.trim(), currency), money(taxAmount.trim(), currency)).amount;
      }
      if (amount.trim()) return money(amount.trim(), currency).amount;
    } catch {
      return null;
    }
    return null;
  }, [taxPreview, netAmount, taxAmount, amount, currency]);

  const allocationTotalAmount = taxPreview?.netAmountRaw ?? amount;

  function applyCategoryPolicy(category: CostCategoryRow | null | undefined) {
    if (!category) return;
    if (isProjectRouteMode) {
      if (category.family !== 'direct_project') return;
      applyPeriodBehavior(category.defaultPeriodBehavior);
      setPolicyOverridden(false);
      return;
    }
    if (category.family) {
      setCostFamily(category.family);
    }
    const defaultMethod = category.defaultAllocationMethod;
    if (defaultMethod && isWeightAllocationMethod(defaultMethod)) {
      setAllocationDriverMethod(defaultMethod);
      setAllocations([]);
    } else if (defaultMethod === 'manual_amount' || defaultMethod === 'manual_percent') {
      setAllocationDriverMethod('');
    }
    applyPeriodBehavior(category.defaultPeriodBehavior);
    setPolicyOverridden(false);
  }

  function isCategoryCompatibleWithDestination(
    category: CostCategoryRow,
    mode: CostDestinationMode,
    stockPurchase: boolean,
  ): boolean {
    if (mode === 'project_single') {
      return category.family === 'direct_project';
    }
    if (mode === 'project_multi') {
      return category.family === 'direct_project';
    }
    if (category.family === 'direct_project') {
      return stockPurchase;
    }
    return true;
  }

  function clearCategoryIncompatibleWithDestination(
    mode: CostDestinationMode,
    stockPurchase = inventoryStockPurchase,
  ) {
    if (!costCategoryId) return;
    const category = categories.find((item) => item.id === costCategoryId);
    if (!category) return;
    if (!isCategoryCompatibleWithDestination(category, mode, stockPurchase)) {
      setCostCategoryId('');
    }
  }

  function applyPeriodBehavior(behavior: CategoryPeriodBehavior | null | undefined) {
    if (!behavior) {
      setAllocationScheduleMode('');
      return;
    }
    const scheduleMode = scheduleModeFromCategoryPeriodBehavior(behavior);
    setAllocationScheduleMode(scheduleMode ?? '');
    if (behavior === 'one_time') {
      setRecurrenceCadence('one_time');
      return;
    }
    if (behavior === 'monthly') {
      setRecurrenceCadence('monthly');
      return;
    }
    setRecurrenceCadence('yearly');
  }

  function handleTargetingChange(value: string) {
    setTargeting(value);
    if (value === OVERHEAD_VALUE || value === NONE_VALUE) {
      if (destination === 'project') setDestination('general');
    } else {
      setDestination('project');
      setRememberedSingleProjectId(value);
      onProjectChange?.(value);
    }
  }

  function commitCostDestinationChange(mode: CostDestinationMode) {
    const headerProjectId =
      costDestinationMode === 'project_single' &&
      targeting !== OVERHEAD_VALUE &&
      targeting !== NONE_VALUE
        ? targeting
        : null;

    if (headerProjectId) {
      setRememberedSingleProjectId(headerProjectId);
    }

    applyCostDestinationChange(mode);
  }

  function handleCostDestinationChange(mode: CostDestinationMode) {
    if (mode === costDestinationMode) return;

    const headerProjectId =
      costDestinationMode === 'project_single' &&
      targeting !== OVERHEAD_VALUE &&
      targeting !== NONE_VALUE
        ? targeting
        : null;

    if (shouldConfirmLeavingSingleProject(costDestinationMode, mode, headerProjectId)) {
      setPendingDestinationMode(mode);
      setDestinationConfirmOpen(true);
      return;
    }

    commitCostDestinationChange(mode);
  }

  function handleDestinationConfirmOpenChange(open: boolean) {
    setDestinationConfirmOpen(open);
    if (!open) {
      setPendingDestinationMode(null);
    }
  }

  function confirmPendingDestinationChange() {
    const mode = pendingDestinationMode;
    if (!mode) return;
    commitCostDestinationChange(mode);
    setPendingDestinationMode(null);
  }

  function applyCostDestinationChange(mode: CostDestinationMode) {
    setCostDestinationMode(mode);
    clearCategoryIncompatibleWithDestination(mode);
    switch (mode) {
      case 'project_single': {
        handleDestinationChange('project');
        setAllocationIntent('project_allocate');
        setCostFamily('direct_project');
        setAllocations([]);
        setAllocationDriverMethod('');
        break;
      }
      case 'project_multi': {
        handleDestinationChange('general');
        setAllocationIntent('project_allocate');
        setCostFamily('direct_project');
        setAllocationDriverMethod('');
        break;
      }
      case 'auto_pool': {
        handleDestinationChange('general');
        setAllocationIntent('auto_pool');
        setAllocations([]);
        setAllocationDriverMethod('');
        break;
      }
      case 'company_only': {
        handleDestinationChange('general');
        setAllocationIntent('company_only');
        setAllocations([]);
        setAllocationDriverMethod('');
        break;
      }
      default: {
        const _exhaustive: never = mode;
        return _exhaustive;
      }
    }
  }

  function handleDestinationChange(value: ExpenseDestination) {
    setDestination(value);
    if (value === 'project') {
      setInventoryStockPurchase(false);
      setInventoryItemId('');
      setInventoryPurchaseQty('');
      if (targeting === OVERHEAD_VALUE || targeting === NONE_VALUE) {
        const restored = resolveRestoredSingleProjectId(rememberedSingleProjectId, projectIds);
        if (restored) {
          setTargeting(restored);
          onProjectChange?.(restored);
        }
      }
      if (costFamily === 'asset_capital') setCostFamily('');
      return;
    }
    if (value === 'general') {
      setTargeting(OVERHEAD_VALUE);
      setInventoryStockPurchase(false);
      setInventoryItemId('');
      setInventoryPurchaseQty('');
      if (costFamily === 'asset_capital') setCostFamily('');
      return;
    }
    if (value === 'inventory') {
      setTargeting(OVERHEAD_VALUE);
      setShowAdvancedOptions(true);
      setInventoryStockPurchase(true);
      if (costFamily === 'asset_capital') setCostFamily('');
      return;
    }
    setInventoryStockPurchase(false);
    setInventoryItemId('');
    setInventoryPurchaseQty('');
    setCostFamily('asset_capital');
    setCostCategoryId('');
    setShowAdvancedOptions(true);
  }

  const filteredCategories = (costFamily
    ? categories.filter((category) => category.family === costFamily)
    : categories
  ).filter((category) => !isDeprecatedForNewTransactionEntry(category.key));

  const projectCategoryItems = categories.filter(
    (category) =>
      category.family === 'direct_project' &&
      !isDeprecatedForNewTransactionEntry(category.key),
  );

  const categoriesByFamily = isProjectRouteMode
    ? projectCategoryItems.length > 0
      ? [{ family: 'direct_project' as CostFamily, items: projectCategoryItems }]
      : []
    : COST_FAMILY_ORDER.map((family) => ({
        family,
        items: filteredCategories.filter((category) => category.family === family),
      })).filter((group) => {
        if (group.items.length === 0) return false;
        if (group.family !== 'direct_project') return true;
        return costFamily === 'direct_project' || inventoryStockPurchase;
      });

  const policyMethodMatches =
    !selectedCategory?.defaultAllocationMethod ||
    (isWeightAllocationMethod(selectedCategory.defaultAllocationMethod)
      ? allocationDriverMethod === selectedCategory.defaultAllocationMethod
      : !allocationDriverMethod);

  const policyPeriodMatches = (() => {
    const behavior = selectedCategory?.defaultPeriodBehavior;
    if (!behavior) return true;
    if (behavior === 'one_time') return recurrenceCadence === 'one_time';
    if (behavior === 'monthly') return recurrenceCadence === 'monthly';
    return recurrenceCadence === 'yearly' || Boolean(allocationPeriodStart && allocationPeriodEnd);
  })();

  const showingPolicyOverride =
    Boolean(selectedCategory) && (policyOverridden || !policyMethodMatches || !policyPeriodMatches);

  const captureNetAmount = netAmount.trim() || taxPreview?.netAmountRaw || '';
  const overlapHits = React.useMemo(() => {
    if (mode !== 'create' || !vendorId || !captureNetAmount.trim()) return [];
    return findSimilarOpenApBillsForExpense(
      {
        vendorId,
        projectId: projectId || null,
        netAmount: captureNetAmount,
        currency,
      },
      apBillOverlapCandidates,
    ).map((bill) => ({
      id: bill.id,
      label: bill.reference?.trim() || bill.id.slice(0, 8),
      amount: bill.netAmount,
      currency: bill.currency,
      href: `/procurement/ap/${bill.id}`,
    }));
  }, [apBillOverlapCandidates, captureNetAmount, currency, mode, projectId, vendorId]);

  function renderAdvancedHiddenInputs() {
    return (
      <>
        <input type="hidden" name="allocationDriverMethod" value={allocationDriverMethod} />
        <input type="hidden" name="allocationPeriodStart" value={allocationPeriodStart} />
        <input type="hidden" name="allocationPeriodEnd" value={allocationPeriodEnd} />
        <input type="hidden" name="allocationScheduleMode" value={allocationScheduleMode} />
        <input type="hidden" name="recurrenceCadence" value={recurrenceCadence} />
        <input type="hidden" name="recurrenceCustomLabel" value={recurrenceCustomLabel} />
        <input type="hidden" name="costFamily" value={submitCostFamily} />
        <input type="hidden" name="inventoryStockPurchase" value={inventoryStockPurchase ? 'true' : 'false'} />
        <input type="hidden" name="inventoryItemId" value={inventoryItemId} />
        <input type="hidden" name="inventoryPurchaseQty" value={inventoryPurchaseQty} />
        <input type="hidden" name="notes" value={notes} />
        <input type="hidden" name="netAmount" value={netAmount} />
        <input type="hidden" name="taxAmount" value={taxAmount} />
        <input type="hidden" name="paymentMethod" value={
          paymentMethod === 'other' ? paymentMethodOther.trim() || 'other' : paymentMethod
        } />
        <input type="hidden" name="paymentInstrumentId" value={paymentInstrumentId} />
        <input type="hidden" name="vendorId" value={vendorId} />
        <input type="hidden" name="workPackageId" value={workPackageId} />
      </>
    );
  }

  return (
    <div data-pf-region="finance" className="flex min-w-0 w-full flex-col gap-4">
      {displayError ? (
        <p
          role="alert"
          className="rounded-md border border-[var(--pf-action-danger)] bg-[var(--pf-status-danger-bg)] px-3 py-2 text-start text-sm text-[var(--pf-status-danger-fg)]"
        >
          {displayError}
        </p>
      ) : null}
      {mode === 'create' ? (
        <ExpenseApOverlapWarning hits={overlapHits} namespace="expenses.capture" />
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirmDistinctCosts" value="true" className="mt-1" />
        <span>{t('capture.overlapConfirmDistinct')}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="acknowledgeDuplicateVendorReference" value="true" className="mt-1" />
        <span>{t('capture.referenceMatchAck')}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="changeAcknowledged" value="true" className="mt-1" />
        <span>{t('capture.confirmClosedMonth')}</span>
      </label>

      <section className="flex min-w-0 flex-col gap-4">
        <MainAppFormGrid dense>
        <Field label={t('fields.amount')} required error={fieldErrors.amount} className={mainAppFieldSpan.lg}>
          {(controlProps) => (
            <MoneyInput
              {...controlProps}
              value={amount}
              onValueChange={(value) => {
                setAmount(value);
                onAmountChange?.(value);
              }}
              currency={currency}
              disabled={readOnly}
              autoFocus={mode === 'create'}
              className="text-lg"
            />
          )}
        </Field>

        <input type="hidden" name="currency" value={currency} />
        <input type="hidden" name="amount" value={amount} />

        <Field
          label={t('fields.amountTaxMode')}
          error={fieldErrors.vatMode ?? fieldErrors.amountIncludesTax}
          description={t('fields.amountTaxModeHint')}
          className={mainAppFieldSpan.full}
        >
          {(controlProps) => (
            <ExpenseVatModeSelector
              value={vatMode}
              onChange={setVatMode}
              disabled={readOnly || hasManualTaxOverride}
              controlId={controlProps.id}
              describedBy={controlProps['aria-describedby']}
            />
          )}
        </Field>

        {taxPreview ? (
          <dl
            className={`${mainAppFieldSpan.full} grid gap-2 rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] px-3 py-2 text-sm sm:grid-cols-3`}
            aria-live="polite"
          >
            <div>
              <dt className="text-xs text-[var(--pf-text-muted)]">{t('fields.previewNet')}</dt>
              <dd className="pf-ltr-island font-medium tabular-nums" dir="ltr">
                {taxPreview.net}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--pf-text-muted)]">{t('fields.previewTax')}</dt>
              <dd className="pf-ltr-island font-medium tabular-nums" dir="ltr">
                {taxPreview.tax}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--pf-text-muted)]">{t('fields.previewGross')}</dt>
              <dd className="pf-ltr-island font-medium tabular-nums" dir="ltr">
                {taxPreview.gross}
              </dd>
            </div>
            <div className="flex justify-end sm:col-span-3">
              <ContextualInfo
                dialogTitle={t('fields.amount')}
                content={t('fields.previewActualHint')}
                size="sm"
              />
            </div>
          </dl>
        ) : null}
        </MainAppFormGrid>

        <VendorSelector
          vendors={vendors}
          vendorId={vendorId}
          supplierName={supplierName}
          onVendorIdChange={setVendorId}
          onSupplierNameChange={setSupplierName}
          disabled={readOnly}
          onVendorSelected={(vendor) => {
            if (vendor?.defaultPaymentTermId) {
              setPaymentTermId(vendor.defaultPaymentTermId);
            }
          }}
        />

        <SupplierCostGuidance
          vendorId={vendorId}
          projectId={projectId || null}
          referenceText={description}
          bills={
            supplierBillReferences ??
            apBillOverlapCandidates.map((bill) => ({
              id: bill.id,
              vendorId: bill.vendorId,
              reference: bill.reference,
              status: bill.status,
            }))
          }
        />

        <MainAppFormGrid dense>
        <Field label={t('destination.label')} description={t('fields.expenseType')} className={mainAppFieldSpan.lg}>
          {(controlProps) => (
            <Select
              value={costDestinationMode}
              onValueChange={(value) => handleCostDestinationChange(value as CostDestinationMode)}
              disabled={readOnly || destination === 'inventory' || destination === 'asset'}
            >
              <SelectTrigger {...controlProps}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="project_single">{t('destination.projectSingle')}</SelectItem>
                <SelectItem value="project_multi">{t('destination.projectMulti')}</SelectItem>
                <SelectItem value="auto_pool">{t('destination.autoPool')}</SelectItem>
                <SelectItem value="company_only">{t('destination.companyOnly')}</SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>

        {isProjectDestinationMode ? (
          <>
            <Field label={t('fields.project')} className={mainAppFieldSpan.lg}>
              {(controlProps) => (
                <Select
                  value={targeting === OVERHEAD_VALUE ? NONE_VALUE : targeting}
                  onValueChange={(value) =>
                    handleTargetingChange(value === NONE_VALUE ? OVERHEAD_VALUE : value)
                  }
                  disabled={readOnly}
                >
                  <SelectTrigger {...controlProps}>
                    <SelectValue placeholder={t('placeholders.target')} />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <input type="hidden" name="allocationIntent" value="project_allocate" />
          </>
        ) : (
          <>
            {destination === 'inventory' ? (
              <p className={`${mainAppFieldSpan.full} text-sm text-[var(--pf-text-secondary)]`}>
                {t('destination.inventory')}
              </p>
            ) : null}
            {destination === 'asset' ? (
              <p className={`${mainAppFieldSpan.full} text-sm text-[var(--pf-text-secondary)]`}>
                {t('destination.asset')}
              </p>
            ) : null}
            <input type="hidden" name="destinationTarget" value={OVERHEAD_VALUE} />
            <input type="hidden" name="allocationIntent" value={allocationIntent} />
          </>
        )}

        {showMultiProjectAllocation ? (
          <div id="expense-allocation" className={`${mainAppFieldSpan.full} flex scroll-mt-24 flex-col gap-3`}>
            <div className="flex items-center gap-1">
              <span className="text-sm font-medium">{t('destination.projectMulti')}</span>
              <ContextualInfo
                dialogTitle={t('destination.projectMulti')}
                content={t('destination.projectMultiHint')}
                size="sm"
              />
            </div>
            <AllocationEditor
              currency={currency}
              totalAmount={allocationTotalAmount}
              projects={projects}
              categories={categories}
              value={allocations}
              onChange={setAllocations}
              disabled={readOnly}
              periodLabel={t(`recurrence.${recurrenceCadence}`)}
            />
          </div>
        ) : null}

        {showGeneralIntentHint ? (
          <div className={`${mainAppFieldSpan.full} flex justify-end`}>
            <ContextualInfo
              dialogTitle={t('destination.label')}
              content={
                costDestinationMode === 'company_only'
                  ? t('allocationIntent.companyOnlyHint')
                  : t('allocationIntent.autoPoolHint')
              }
              size="sm"
            />
          </div>
        ) : null}

        <input
          type="hidden"
          name="allocations"
          value={includeManualAllocations ? serializeAllocationsForSubmit(allocations) : '[]'}
        />

        {showSharedAllocationWarning ? (
          <p
            role="status"
            className={`${mainAppFieldSpan.full} rounded-md border border-[var(--pf-status-warning-border)] bg-[var(--pf-status-warning-bg)] px-3 py-2 text-start text-sm text-[var(--pf-status-warning-fg)]`}
          >
            {t('lifecycle.sharedUnallocatedWarning')}
          </p>
        ) : null}

        <input type="hidden" name="projectId" value={projectId} />

        <div id="expense-category" className={`${mainAppFieldSpan.lg} scroll-mt-24`}>
          <Field
            label={isProjectRouteMode ? t('fields.projectCostType') : t('fields.category')}
            description={
              isProjectRouteMode
                ? t('fields.projectCostTypeHint')
                : t('fields.categoryRequiredHint')
            }
            optionalLabel={isProjectRouteMode ? tCommon('labels.optional') : undefined}
            error={fieldErrors.costCategoryId}
          >
            {(controlProps) => (
              <Select
                value={costCategoryId || NONE_VALUE}
                onValueChange={(value) => {
                  const nextId = value === NONE_VALUE ? '' : value;
                  const category = categories.find((item) => item.id === nextId);
                  if (
                    category &&
                    !isCategoryCompatibleWithDestination(
                      category,
                      costDestinationMode,
                      inventoryStockPurchase,
                    )
                  ) {
                    return;
                  }
                  setCostCategoryId(nextId);
                  if (nextId && category) {
                    applyCategoryPolicy(category);
                    if (
                      !isProjectDestinationMode &&
                      (category.family === 'shared' || category.family === 'business_overhead')
                    ) {
                      setShowAdvancedOptions(true);
                    }
                  } else {
                    setPolicyOverridden(false);
                  }
                }}
                disabled={readOnly}
              >
                <SelectTrigger {...controlProps} id="expense-category-control">
                  <SelectValue placeholder={t('placeholders.category')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE_VALUE}>{t('placeholders.category')}</SelectItem>
                  {categoriesByFamily.map((group) => (
                    <SelectGroup key={group.family}>
                      <SelectLabel>{t(`costFamilies.${group.family}`)}</SelectLabel>
                      {group.items.map((category) => (
                        <SelectItem key={category.id} value={category.id}>
                          {displayCostCategoryName(category, (key) => t(key))}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <input type="hidden" name="costCategoryId" value={costCategoryId} />

        {isInternalPayrollCategory ? (
          <p
            role="status"
            className={`${mainAppFieldSpan.full} rounded-md border border-[var(--pf-status-warning-border)] bg-[var(--pf-status-warning-bg)] px-3 py-2 text-start text-sm text-[var(--pf-status-warning-fg)]`}
          >
            {t('fields.internalPayrollWarning')}
          </p>
        ) : null}

        <Field label={t('fields.date')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.md}>
          {(controlProps) => (
            <Input
              {...controlProps}
              type="date"
              name="expenseDate"
              value={expenseDate}
              onChange={(event) => {
                setExpenseDate(event.target.value);
                onExpenseDateChange?.(event.target.value);
              }}
              disabled={readOnly}
              dir="ltr"
            />
          )}
        </Field>

        <Field label={t('fields.description')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.lg}>
          {(controlProps) => (
            <Input
              {...controlProps}
              name="description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              disabled={readOnly}
              placeholder={t('placeholders.description')}
            />
          )}
        </Field>
        </MainAppFormGrid>

        <PaymentMethodPicker
          paymentMethod={paymentMethod}
          paymentMethodOther={paymentMethodOther}
          paymentInstrumentId={paymentInstrumentId}
          instruments={paymentInstruments}
          onPaymentMethodChange={setPaymentMethod}
          onPaymentMethodOtherChange={setPaymentMethodOther}
          onPaymentInstrumentChange={setPaymentInstrumentId}
          disabled={readOnly}
        />

        <ExpensePaymentStructureFields
          initialStructure={paymentStructure}
          initialCount={Number(installmentCount) > 1 ? installmentCount : '6'}
          initialFirstDate={installmentStartDate || expenseDate}
          initialLines={(cashInstallmentSchedule?.lines ?? []).map((line) => ({
            dueDate: line.dueDate,
            amount: line.amount,
          }))}
          grossAmount={payableGrossAmount}
          currency={currency}
          paidCount={initialValues?.installmentsPaidCount ?? 0}
          expenseDate={expenseDate}
          readOnly={readOnly}
          automaticInstallmentPayment={automaticInstallmentPayment}
          onAutomaticInstallmentPaymentChange={setAutomaticInstallmentPayment}
          onStructureChange={(structure) => {
            setPaymentStructure(structure);
            if (structure === 'installments') setMarkPaid(false);
          }}
        />

        {recordedPayment ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">
            <a href="#expense-payment" className="font-medium text-[var(--pf-text-primary)] underline">
              {t('payment.correctTitle')}
            </a>
          </p>
        ) : paymentStructure === 'single' ? (
          <div className="flex flex-col gap-2">
            <label className="flex cursor-pointer items-start gap-3">
              <Checkbox
                checked={markPaid}
                onCheckedChange={(checked) => setMarkPaid(checked === true)}
                disabled={readOnly}
                aria-label={t('payment.markPaid')}
              />
              <span className="text-sm">{t('payment.markPaid')}</span>
            </label>
            {markPaid ? (
              <Field label={t('payment.paidDate')}>
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    type="date"
                    value={paidAt}
                    onChange={(event) => setPaidAt(event.target.value)}
                    disabled={readOnly}
                    dir="ltr"
                  />
                )}
              </Field>
            ) : null}
            <input
              type="hidden"
              name="markPaidOnCreate"
              value={paymentStructure === 'single' && markPaid ? 'true' : 'false'}
            />
            <input
              type="hidden"
              name="paidAt"
              value={paymentStructure === 'single' && markPaid ? paidAt : ''}
            />
          </div>
        ) : (
          <>
            <input type="hidden" name="markPaidOnCreate" value="false" />
            <input type="hidden" name="paidAt" value="" />
          </>
        )}

        {children}
      </section>

      {!showAdvancedOptions ? (
        <>
          {renderAdvancedHiddenInputs()}
          <Button
            type="button"
            variant="ghost"
            className="self-start"
            onClick={() => setShowAdvancedOptions(true)}
          >
            {t('advancedOptions')}
            <ChevronRight className={rtlFlipClassName('size-4')} aria-hidden />
          </Button>
        </>
      ) : (
        <section className="flex flex-col gap-4 rounded-lg border border-[var(--pf-border-default)] p-4">
          <h2 className="text-sm font-semibold">{t('advancedOptions')}</h2>

          <MainAppFormGrid dense>
          {projectId ? (
            <Field label={t('fields.workPackage')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.lg}>
              {(controlProps) => (
                <Select
                  value={workPackageId || NONE_VALUE}
                  onValueChange={(value) => setWorkPackageId(value === NONE_VALUE ? '' : value)}
                  disabled={readOnly}
                >
                  <SelectTrigger {...controlProps}>
                    <SelectValue placeholder={t('placeholders.workPackageDefault')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>{t('placeholders.workPackageDefault')}</SelectItem>
                    {workPackages.map((pkg) => (
                      <SelectItem key={pkg.id} value={pkg.id}>
                        {pkg.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          ) : (
            <input type="hidden" name="workPackageId" value={workPackageId} />
          )}

          {vendorId && selectedVendorName ? (
            <p className={`${mainAppFieldSpan.full} text-sm text-[var(--pf-text-secondary)]`}>
              {t('vendor.advancedSynced', { name: selectedVendorName })}
            </p>
          ) : null}

          {paymentTerms.length > 0 && paymentStructure === 'single' ? (
            <Field label={t('fields.paymentTerm')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.lg}>
              {(controlProps) => (
                <>
                  <input type="hidden" name="paymentTermId" value={paymentTermId} />
                  <Select
                    value={paymentTermId || NONE_VALUE}
                    onValueChange={(value) => setPaymentTermId(value === NONE_VALUE ? '' : value)}
                    disabled={readOnly}
                  >
                    <SelectTrigger {...controlProps}>
                      <SelectValue placeholder={t('placeholders.paymentTerm')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE_VALUE}>{t('placeholders.paymentTermNone')}</SelectItem>
                      {paymentTerms.map((term) => (
                        <SelectItem key={term.id} value={term.id}>
                          {term.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </>
              )}
            </Field>
          ) : (
            <input type="hidden" name="paymentTermId" value="" />
          )}

          {paymentStructure === 'single' ? (
            <Field label={t('payment.dueDate')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.md}>
              {(controlProps) => (
                <Input
                  {...controlProps}
                  type="date"
                  name="dueDate"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                  disabled={readOnly}
                />
              )}
            </Field>
          ) : (
            <input type="hidden" name="dueDate" value="" />
          )}

          <Field label={t('destination.label')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.lg}>
            {(controlProps) => (
              <Select
                value={destination}
                onValueChange={(value) => handleDestinationChange(value as ExpenseDestination)}
                disabled={readOnly}
              >
                <SelectTrigger {...controlProps}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="project">{t('destination.project')}</SelectItem>
                  <SelectItem value="general">{t('generalBusiness')}</SelectItem>
                  <SelectItem value="inventory">{t('destination.inventory')}</SelectItem>
                  <SelectItem value="asset">{t('destination.asset')}</SelectItem>
                </SelectContent>
              </Select>
            )}
          </Field>
          </MainAppFormGrid>

          {inventoryItems.length > 0 ? (
            <div className="flex flex-col gap-4 rounded-md border border-dashed border-[var(--pf-border-default)] p-3">
              <label className="flex cursor-pointer items-start gap-3">
                <Checkbox
                  checked={inventoryStockPurchase}
                  onCheckedChange={(checked) => {
                    const next = checked === true;
                    setInventoryStockPurchase(next);
                    if (!next) {
                      setInventoryItemId('');
                      setInventoryPurchaseQty('');
                      clearCategoryIncompatibleWithDestination(costDestinationMode, false);
                      if (destination === 'inventory') {
                        setDestination(projectId ? 'project' : 'general');
                      }
                    } else {
                      setDestination('inventory');
                      setTargeting(OVERHEAD_VALUE);
                    }
                  }}
                  disabled={readOnly}
                  aria-label={t('fields.inventoryStockPurchase')}
                />
                <span className="text-sm leading-snug">{t('fields.inventoryStockPurchase')}</span>
              </label>
              <input
                type="hidden"
                name="inventoryStockPurchase"
                value={inventoryStockPurchase ? 'true' : 'false'}
              />

              {inventoryStockPurchase ? (
                <MainAppFormGrid dense>
                  <Field label={t('fields.inventoryItem')} error={fieldErrors.inventoryItemId} className={mainAppFieldSpan.lg}>
                    {(controlProps) => (
                      <Select
                        value={inventoryItemId || NONE_VALUE}
                        onValueChange={(value) =>
                          setInventoryItemId(value === NONE_VALUE ? '' : value)
                        }
                        disabled={readOnly}
                      >
                        <SelectTrigger {...controlProps}>
                          <SelectValue placeholder={t('placeholders.inventoryItem')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE_VALUE}>{t('placeholders.inventoryItem')}</SelectItem>
                          {inventoryItems.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {item.name}
                              {item.unit ? ` (${item.unit})` : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </Field>
                  <input type="hidden" name="inventoryItemId" value={inventoryItemId} />

                  <Field
                    label={t('fields.inventoryPurchaseQty')}
                    error={fieldErrors.inventoryPurchaseQty}
                    description={t('fields.inventoryPurchaseQtyHint')}
                    className={mainAppFieldSpan.md}
                  >
                    {(controlProps) => (
                      <Input
                        {...controlProps}
                        name="inventoryPurchaseQty"
                        value={inventoryPurchaseQty}
                        onChange={(event) => setInventoryPurchaseQty(event.target.value)}
                        disabled={readOnly}
                        inputMode="decimal"
                        dir="ltr"
                      />
                    )}
                  </Field>
                </MainAppFormGrid>
              ) : (
                <>
                  <input type="hidden" name="inventoryItemId" value="" />
                  <input type="hidden" name="inventoryPurchaseQty" value="" />
                </>
              )}
            </div>
          ) : (
            <>
              <input type="hidden" name="inventoryStockPurchase" value={inventoryStockPurchase ? 'true' : 'false'} />
              <input type="hidden" name="inventoryItemId" value={inventoryItemId} />
              <input type="hidden" name="inventoryPurchaseQty" value={inventoryPurchaseQty} />
            </>
          )}

          <input type="hidden" name="costFamily" value={submitCostFamily} />

          {selectedCategory ? (
            <div
              role="status"
              className={`${mainAppFieldSpan.full} rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] px-3 py-2 text-start text-sm`}
            >
              <div className="flex items-center gap-1 font-medium text-[var(--pf-text-primary)]">
                {t('categoryPolicy.title')}
                <ContextualInfo
                  dialogTitle={t('categoryPolicy.title')}
                  content={t('categoryPolicy.overrideHint')}
                  size="sm"
                />
              </div>
              <dl className="mt-2 grid gap-1 text-xs text-[var(--pf-text-secondary)] sm:grid-cols-3">
                <div>
                  <dt className="text-[var(--pf-text-muted)]">{t('categoryPolicy.family')}</dt>
                  <dd>{t(`costFamilies.${selectedCategory.family}`)}</dd>
                </div>
                <div>
                  <dt className="text-[var(--pf-text-muted)]">{t('categoryPolicy.method')}</dt>
                  <dd>
                    {selectedCategory.defaultAllocationMethod
                      ? selectedCategory.defaultAllocationMethod === 'manual_amount'
                        ? t('allocation.methods.amount')
                        : selectedCategory.defaultAllocationMethod === 'manual_percent'
                          ? t('allocation.methods.percent')
                          : t(`allocation.methods.${selectedCategory.defaultAllocationMethod}`)
                      : t('categoryPolicy.none')}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--pf-text-muted)]">{t('categoryPolicy.period')}</dt>
                  <dd>
                    {selectedCategory.defaultPeriodBehavior
                      ? t(`recurrence.${selectedCategory.defaultPeriodBehavior}`)
                      : t('categoryPolicy.none')}
                  </dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-[var(--pf-text-muted)]">
                {showingPolicyOverride ? t('categoryPolicy.overridden') : t('categoryPolicy.fromPolicy')}
              </p>
            </div>
          ) : null}

          {isOverhead ? (
            <p className="text-sm text-[var(--pf-text-secondary)]">
              {t('fields.recurrenceUseDrafts')}{' '}
              <Link href="/recurring-drafts" className="underline underline-offset-2">
                {t('fields.recurrenceDraftsLink')}
              </Link>
            </p>
          ) : null}

          <input type="hidden" name="recurrenceCadence" value={recurrenceCadence} />
          <input type="hidden" name="recurrenceCustomLabel" value={recurrenceCustomLabel} />

          {showAllocationControls ? (
            <div id="expense-allocation" className="flex scroll-mt-24 flex-col gap-3">
              <MainAppFormGrid dense>
              <Field label={t('allocation.driverLabel')} className={mainAppFieldSpan.lg}>
                {(controlProps) => (
                  <Select
                    value={allocationDriverMethod || MANUAL_DRIVER}
                    onValueChange={(value) => {
                      setPolicyOverridden(true);
                      if (value === MANUAL_DRIVER) {
                        setAllocationDriverMethod('');
                        return;
                      }
                      setAllocationDriverMethod(value as AllocationMethod);
                      setAllocations([]);
                    }}
                    disabled={readOnly}
                  >
                    <SelectTrigger {...controlProps}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={MANUAL_DRIVER}>{t('allocation.driverManual')}</SelectItem>
                      {WEIGHT_METHODS.map((method) => (
                        <SelectItem key={method} value={method}>
                          {t(`allocation.methods.${method}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>
              </MainAppFormGrid>
              <input type="hidden" name="allocationDriverMethod" value={allocationDriverMethod} />
              <input type="hidden" name="allocationScheduleMode" value={allocationScheduleMode} />

              {usesAutomaticDriver || selectedCategory?.defaultPeriodBehavior === 'date_range' ? (
                <MainAppFormGrid dense>
                  <Field label={t('allocation.periodStart')} className={mainAppFieldSpan.md}>
                    {(controlProps) => (
                      <Input
                        {...controlProps}
                        type="date"
                        name="allocationPeriodStart"
                        value={allocationPeriodStart}
                        onChange={(event) => {
                          setAllocationPeriodStart(event.target.value);
                          setPolicyOverridden(true);
                        }}
                        disabled={readOnly}
                        dir="ltr"
                      />
                    )}
                  </Field>
                  <Field label={t('allocation.periodEnd')} className={mainAppFieldSpan.md}>
                    {(controlProps) => (
                      <Input
                        {...controlProps}
                        type="date"
                        name="allocationPeriodEnd"
                        value={allocationPeriodEnd}
                        onChange={(event) => {
                          setAllocationPeriodEnd(event.target.value);
                          setPolicyOverridden(true);
                        }}
                        disabled={readOnly}
                        dir="ltr"
                      />
                    )}
                  </Field>
                </MainAppFormGrid>
              ) : (
                <>
                  <input type="hidden" name="allocationPeriodStart" value="" />
                  <input type="hidden" name="allocationPeriodEnd" value="" />
                </>
              )}

              <div className="flex justify-end">
                <ContextualInfo
                  dialogTitle={t('allocation.driverLabel')}
                  content={
                    usesAutomaticDriver
                      ? t('allocation.autoDriverHint')
                      : `${t('allocation.period')}: ${t(`recurrence.${recurrenceCadence}`)}${
                          hasProjectAllocation ? ` · ${t('lifecycle.overheadAllocatedHint')}` : ''
                        }`
                  }
                  size="sm"
                />
              </div>

              {!usesAutomaticDriver ? (
                <AllocationEditor
                  currency={currency}
                  totalAmount={allocationTotalAmount}
                  projects={projects}
                  categories={categories}
                  value={allocations}
                  onChange={setAllocations}
                  disabled={readOnly}
                  periodLabel={t(`recurrence.${recurrenceCadence}`)}
                />
              ) : null}
            </div>
          ) : (
            <>
              <input type="hidden" name="allocationDriverMethod" value={allocationDriverMethod} />
              <input type="hidden" name="allocationScheduleMode" value={allocationScheduleMode} />
              <input type="hidden" name="allocationPeriodStart" value={allocationPeriodStart} />
              <input type="hidden" name="allocationPeriodEnd" value={allocationPeriodEnd} />
            </>
          )}

          <MainAppFormGrid dense>
            <Field label={t('fields.notes')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.full}>
              {(controlProps) => (
                <Textarea
                  {...controlProps}
                  name="notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  disabled={readOnly}
                  rows={3}
                />
              )}
            </Field>
          </MainAppFormGrid>

          <div className="flex flex-col gap-4 border-t border-[var(--pf-border-default)] pt-4">
            <h3 className="text-sm font-semibold">{tCommon('actions.showAdvanced')}</h3>

            <MainAppFormGrid dense>
              <Field label={t('fields.netAmount')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.lg}>
                {(controlProps) => (
                  <MoneyInput
                    {...controlProps}
                    name="netAmount"
                    value={netAmount}
                    onValueChange={setNetAmount}
                    currency={currency}
                    disabled={readOnly}
                  />
                )}
              </Field>

              <Field label={t('fields.taxAmount')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.lg}>
                {(controlProps) => (
                  <MoneyInput
                    {...controlProps}
                    name="taxAmount"
                    value={taxAmount}
                    onValueChange={setTaxAmount}
                    currency={currency}
                    disabled={readOnly}
                  />
                )}
              </Field>
            </MainAppFormGrid>
          </div>
        </section>
      )}

      <ExpenseDestinationChangeConfirmDialog
        open={destinationConfirmOpen}
        onOpenChange={handleDestinationConfirmOpenChange}
        onConfirm={confirmPendingDestinationChange}
      />
    </div>
  );
}

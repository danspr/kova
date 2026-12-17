import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Landmark,
  Pencil,
  Plus,
  Receipt,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  FundingAccount,
  FundingAccountType,
  PaymentRecord,
  PaymentStatus,
  PaymentType,
  ProductPurchase,
  WishlistItem,
} from '../types/kova';
import {formatDateID, formatIDR, todayISO} from '../utils/format';
import {ModalSheet} from './ModalSheet';

interface PaymentsSectionProps {
  purchases: ProductPurchase[];
  fundingAccounts: FundingAccount[];
  payments: PaymentRecord[];
  wishlistItems: WishlistItem[];
  onCreatePurchase: (payload: {
    product_name: string;
    category: string;
    merchant: string;
    total_price_idr: number;
    funding_account_id: number | null;
    borrowed_from_name: string;
    purchase_date: string;
    due_date: string | null;
    wishlist_item_id: number | null;
    notes: string;
    initial_payment_idr: number;
    initial_payment_method: string;
    initial_reference_code: string;
  }) => Promise<void>;
  onUpdatePurchase: (id: number, payload: Partial<ProductPurchase>) => Promise<void>;
  onDeletePurchase: (id: number) => Promise<void>;
  onAddPurchasePayment: (
    purchaseId: number,
    payload: {
      amount_idr: number;
      payment_date: string;
      payment_method: string;
      reference_code: string;
      payment_type: PaymentType;
      status: PaymentStatus;
      notes: string;
    }
  ) => Promise<void>;
  onCreateFundingAccount: (payload: {
    name: string;
    account_type: FundingAccountType;
    notes: string;
  }) => Promise<void>;
  onDeleteFundingAccount: (id: number) => Promise<void>;
  onCreatePayment: (payload: {
    product_name: string;
    category: string;
    amount_idr: number;
    payment_date: string;
    payment_method: string;
    merchant: string;
    reference_code: string;
    payment_type: PaymentType;
    status: PaymentStatus;
    wishlist_item_id: number | null;
    notes: string;
  }) => Promise<void>;
  onUpdatePayment: (id: number, payload: Partial<PaymentRecord>) => Promise<void>;
  onDeletePayment: (id: number) => Promise<void>;
  externalAddOpen: boolean;
  setExternalAddOpen: (open: boolean) => void;
}

type ViewMode = 'purchases' | 'ledger';
type PurchaseStatusFilter = 'all' | 'paying' | 'paid';
type TypeFilter = 'all' | PaymentType;

const DEFAULT_PURCHASE_FORM = {
  product_name: '',
  category: 'Tech & Gear',
  merchant: '',
  total_price_idr: '',
  funding_account_id: '',
  custom_account_name: '',
  purchase_date: todayISO(),
  due_date: '',
  wishlist_item_id: '',
  initial_payment_idr: '0',
  initial_payment_method: 'BCA Transfer',
  initial_reference_code: '',
  notes: '',
};

const DEFAULT_STANDALONE_FORM = {
  product_name: '',
  category: 'Product Purchase',
  amount_idr: '',
  payment_date: todayISO(),
  payment_method: 'BCA Transfer',
  merchant: '',
  reference_code: '',
  payment_type: 'full' as PaymentType,
  status: 'paid' as PaymentStatus,
  wishlist_item_id: '',
  notes: '',
};

export const PaymentsSection: React.FC<PaymentsSectionProps> = ({
  purchases,
  fundingAccounts,
  payments,
  wishlistItems,
  onCreatePurchase,
  onUpdatePurchase,
  onDeletePurchase,
  onAddPurchasePayment,
  onCreateFundingAccount,
  onDeleteFundingAccount,
  onCreatePayment,
  onUpdatePayment,
  onDeletePayment,
  externalAddOpen,
  setExternalAddOpen,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('purchases');
  const [purchaseFilter, setPurchaseFilter] = useState<PurchaseStatusFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [search, setSearch] = useState('');
  const [expandedPurchaseId, setExpandedPurchaseId] = useState<number | null>(
    purchases.find((p) => p.status === 'paying')?.id ?? null
  );

  // Purchase create / edit modal
  const [editingPurchase, setEditingPurchase] = useState<ProductPurchase | null>(null);
  const [purchaseForm, setPurchaseForm] = useState(DEFAULT_PURCHASE_FORM);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);

  // Add payment to purchase modal
  const [payTargetPurchase, setPayTargetPurchase] = useState<ProductPurchase | null>(null);
  const [installmentForm, setInstallmentForm] = useState({
    amount_idr: '',
    payment_date: todayISO(),
    payment_method: 'BCA Transfer',
    reference_code: '',
    payment_type: 'installment' as PaymentType,
    status: 'paid' as PaymentStatus,
    notes: '',
  });
  const [installmentError, setInstallmentError] = useState<string | null>(null);

  // Funding Accounts modal
  const [accountsModalOpen, setAccountsModalOpen] = useState(false);
  const [newAcctForm, setNewAcctForm] = useState({
    name: '',
    account_type: 'savings' as FundingAccountType,
    notes: '',
  });
  const [acctError, setAcctError] = useState<string | null>(null);

  // Standalone payment modal (from All Payments tab or edit existing payment)
  const [standaloneModalOpen, setStandaloneModalOpen] = useState(false);
  const [editingPayment, setEditingPayment] = useState<PaymentRecord | null>(null);
  const [standaloneForm, setStandaloneForm] = useState(DEFAULT_STANDALONE_FORM);
  const [standaloneError, setStandaloneError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);

  const purchaseModalOpen = externalAddOpen || editingPurchase !== null;

  // Map payments by purchase ID
  const paymentsByPurchase = useMemo(() => {
    const map = new Map<number, PaymentRecord[]>();
    for (const rec of payments) {
      if (rec.product_purchase_id != null) {
        const list = map.get(rec.product_purchase_id) ?? [];
        list.push(rec);
        map.set(rec.product_purchase_id, list);
      }
    }
    return map;
  }, [payments]);

  // Compute progress & totals per purchase
  const enrichedPurchases = useMemo(() => {
    return purchases.map((p) => {
      const linked = paymentsByPurchase.get(p.id) ?? [];
      const paidIdr = linked
        .filter((r) => r.status === 'paid')
        .reduce((sum, r) => sum + r.amount_idr, 0);
      const pendingIdr = linked
        .filter((r) => r.status === 'pending')
        .reduce((sum, r) => sum + r.amount_idr, 0);
      const remainingIdr = Math.max(0, p.total_price_idr - paidIdr);
      const pct = Math.min(100, Math.round((paidIdr / p.total_price_idr) * 100));
      return {
        purchase: p,
        linkedPayments: linked,
        paidIdr,
        pendingIdr,
        remainingIdr,
        pct,
      };
    });
  }, [purchases, paymentsByPurchase]);

  const totalOutstandingIdr = enrichedPurchases.reduce((sum, x) => sum + x.remainingIdr, 0);
  const payingCount = enrichedPurchases.filter((x) => x.purchase.status === 'paying').length;
  const paidPurchaseCount = enrichedPurchases.filter((x) => x.purchase.status === 'paid').length;
  const totalSettledAllIdr = payments
    .filter((p) => p.status === 'paid')
    .reduce((sum, p) => sum + p.amount_idr, 0);

  // Outstanding borrowed balance grouped by account
  const accountBalances = useMemo(() => {
    const map = new Map<string, {name: string; remainingIdr: number; activeCount: number}>();
    for (const item of enrichedPurchases) {
      if (item.remainingIdr <= 0) continue;
      const acctName = item.purchase.borrowed_from_name;
      const existing = map.get(acctName);
      if (existing) {
        existing.remainingIdr += item.remainingIdr;
        existing.activeCount += 1;
      } else {
        map.set(acctName, {
          name: acctName,
          remainingIdr: item.remainingIdr,
          activeCount: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.remainingIdr - a.remainingIdr);
  }, [enrichedPurchases]);

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedPurchases.filter(({purchase}) => {
      if (purchaseFilter !== 'all' && purchase.status !== purchaseFilter) return false;
      if (q) {
        const hay =
          `${purchase.product_name} ${purchase.borrowed_from_name} ${purchase.merchant} ${purchase.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedPurchases, purchaseFilter, search]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((rec) => {
      if (typeFilter !== 'all' && rec.payment_type !== typeFilter) return false;
      if (q) {
        const hay =
          `${rec.product_name} ${rec.merchant} ${rec.category} ${rec.reference_code} ${rec.payment_method}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [payments, typeFilter, search]);

  const openNewPurchaseModal = () => {
    setEditingPurchase(null);
    setPurchaseForm({
      ...DEFAULT_PURCHASE_FORM,
      funding_account_id: fundingAccounts[0] ? String(fundingAccounts[0].id) : '__custom__',
    });
    setPurchaseError(null);
    setExternalAddOpen(true);
  };

  const openEditPurchaseModal = (p: ProductPurchase) => {
    setExternalAddOpen(false);
    setEditingPurchase(p);
    setPurchaseForm({
      product_name: p.product_name,
      category: p.category,
      merchant: p.merchant,
      total_price_idr: String(p.total_price_idr),
      funding_account_id: p.funding_account_id ? String(p.funding_account_id) : '__custom__',
      custom_account_name: p.funding_account_id ? '' : p.borrowed_from_name,
      purchase_date: p.purchase_date,
      due_date: p.due_date || '',
      wishlist_item_id: p.wishlist_item_id ? String(p.wishlist_item_id) : '',
      initial_payment_idr: '0',
      initial_payment_method: 'BCA Transfer',
      initial_reference_code: '',
      notes: p.notes,
    });
    setPurchaseError(null);
  };

  const closePurchaseModal = () => {
    setExternalAddOpen(false);
    setEditingPurchase(null);
    setPurchaseError(null);
  };

  const openAddInstallmentModal = (p: ProductPurchase, remainingIdr: number) => {
    setPayTargetPurchase(p);
    setInstallmentForm({
      amount_idr: remainingIdr > 0 ? String(remainingIdr) : '',
      payment_date: todayISO(),
      payment_method: 'BCA Transfer',
      reference_code: '',
      payment_type: remainingIdr > 0 && remainingIdr < p.total_price_idr ? 'installment' : 'full',
      status: 'paid',
      notes: `Repayment toward ${p.borrowed_from_name}`,
    });
    setInstallmentError(null);
  };

  const openEditPaymentModal = (rec: PaymentRecord) => {
    setEditingPayment(rec);
    setStandaloneForm({
      product_name: rec.product_name,
      category: rec.category,
      amount_idr: String(rec.amount_idr),
      payment_date: rec.payment_date,
      payment_method: rec.payment_method,
      merchant: rec.merchant,
      reference_code: rec.reference_code,
      payment_type: rec.payment_type,
      status: rec.status,
      wishlist_item_id: rec.wishlist_item_id ? String(rec.wishlist_item_id) : '',
      notes: rec.notes,
    });
    setStandaloneError(null);
    setStandaloneModalOpen(true);
  };

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const total = Number(purchaseForm.total_price_idr);
    const initialPaid = Number(purchaseForm.initial_payment_idr || 0);
    const isCustomAcct = purchaseForm.funding_account_id === '__custom__' || !purchaseForm.funding_account_id;
    const selectedAcct = fundingAccounts.find(
      (a) => String(a.id) === purchaseForm.funding_account_id
    );
    const borrowedFromName = isCustomAcct
      ? purchaseForm.custom_account_name.trim()
      : selectedAcct?.name || '';

    if (!purchaseForm.product_name.trim()) {
      setPurchaseError('Product name is required.');
      return;
    }
    if (!Number.isFinite(total) || total <= 0) {
      setPurchaseError('Enter a positive total product price in IDR.');
      return;
    }
    if (!borrowedFromName) {
      setPurchaseError('Select or enter the account you borrowed the payment from.');
      return;
    }

    setSaving(true);
    setPurchaseError(null);
    try {
      if (editingPurchase) {
        await onUpdatePurchase(editingPurchase.id, {
          product_name: purchaseForm.product_name.trim(),
          category: purchaseForm.category.trim() || 'Tech & Gear',
          merchant: purchaseForm.merchant.trim(),
          total_price_idr: Math.round(total),
          funding_account_id: isCustomAcct ? null : Number(purchaseForm.funding_account_id),
          borrowed_from_name: borrowedFromName,
          purchase_date: purchaseForm.purchase_date,
          due_date: purchaseForm.due_date || null,
          notes: purchaseForm.notes.trim(),
        });
      } else {
        await onCreatePurchase({
          product_name: purchaseForm.product_name.trim(),
          category: purchaseForm.category.trim() || 'Tech & Gear',
          merchant: purchaseForm.merchant.trim(),
          total_price_idr: Math.round(total),
          funding_account_id: isCustomAcct ? null : Number(purchaseForm.funding_account_id),
          borrowed_from_name: borrowedFromName,
          purchase_date: purchaseForm.purchase_date,
          due_date: purchaseForm.due_date || null,
          wishlist_item_id: purchaseForm.wishlist_item_id ? Number(purchaseForm.wishlist_item_id) : null,
          notes: purchaseForm.notes.trim(),
          initial_payment_idr:
            Number.isFinite(initialPaid) && initialPaid > 0 ? Math.round(initialPaid) : 0,
          initial_payment_method: purchaseForm.initial_payment_method.trim() || 'BCA Transfer',
          initial_reference_code: purchaseForm.initial_reference_code.trim(),
        });
      }
      closePurchaseModal();
    } catch (err) {
      setPurchaseError(err instanceof Error ? err.message : 'Unable to save purchase.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTargetPurchase) return;
    const amt = Number(installmentForm.amount_idr);
    if (!Number.isFinite(amt) || amt <= 0) {
      setInstallmentError('Enter a positive payment amount in IDR.');
      return;
    }
    setSaving(true);
    setInstallmentError(null);
    try {
      await onAddPurchasePayment(payTargetPurchase.id, {
        amount_idr: Math.round(amt),
        payment_date: installmentForm.payment_date,
        payment_method: installmentForm.payment_method.trim() || 'BCA Transfer',
        reference_code: installmentForm.reference_code.trim(),
        payment_type: installmentForm.payment_type,
        status: installmentForm.status,
        notes: installmentForm.notes.trim(),
      });
      setExpandedPurchaseId(payTargetPurchase.id);
      setPayTargetPurchase(null);
    } catch (err) {
      setInstallmentError(err instanceof Error ? err.message : 'Unable to record payment.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAcctForm.name.trim()) {
      setAcctError('Account name is required.');
      return;
    }
    setSaving(true);
    setAcctError(null);
    try {
      await onCreateFundingAccount({
        name: newAcctForm.name.trim(),
        account_type: newAcctForm.account_type,
        notes: newAcctForm.notes.trim(),
      });
      setNewAcctForm({name: '', account_type: 'savings', notes: ''});
    } catch (err) {
      setAcctError(err instanceof Error ? err.message : 'Unable to add funding account.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStandalone = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(standaloneForm.amount_idr);
    if (!standaloneForm.product_name.trim() || !Number.isFinite(amt) || amt <= 0) {
      setStandaloneError('Product name and positive IDR amount are required.');
      return;
    }
    setSaving(true);
    setStandaloneError(null);
    try {
      const payload = {
        product_name: standaloneForm.product_name.trim(),
        category: standaloneForm.category.trim() || 'Product Purchase',
        amount_idr: Math.round(amt),
        payment_date: standaloneForm.payment_date,
        payment_method: standaloneForm.payment_method.trim() || 'BCA Transfer',
        merchant: standaloneForm.merchant.trim(),
        reference_code: standaloneForm.reference_code.trim(),
        payment_type: standaloneForm.payment_type,
        status: standaloneForm.status,
        wishlist_item_id: standaloneForm.wishlist_item_id ? Number(standaloneForm.wishlist_item_id) : null,
        notes: standaloneForm.notes.trim(),
      };
      if (editingPayment) {
        await onUpdatePayment(editingPayment.id, payload);
      } else {
        await onCreatePayment(payload);
      }
      setStandaloneModalOpen(false);
      setEditingPayment(null);
    } catch (err) {
      setStandaloneError(err instanceof Error ? err.message : 'Unable to save payment.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCSV = () => {
    const header = [
      'ID',
      'Product Name',
      'Category',
      'Amount (IDR)',
      'Payment Date',
      'Payment Type',
      'Status',
      'Payment Method',
      'Merchant',
      'Reference Code',
      'Purchase ID',
      'Notes',
    ];
    const escapeCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredPayments.map((p) =>
      [
        p.id,
        p.product_name,
        p.category,
        p.amount_idr,
        p.payment_date,
        p.payment_type,
        p.status,
        p.payment_method,
        p.merchant,
        p.reference_code,
        p.product_purchase_id ?? '',
        p.notes,
      ]
        .map(escapeCell)
        .join(',')
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kova-payment-records-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const payTargetStats = useMemo(() => {
    if (!payTargetPurchase) return {paidIdr: 0, remainingIdr: 0};
    const linked = paymentsByPurchase.get(payTargetPurchase.id) ?? [];
    const paidIdr = linked
      .filter((r) => r.status === 'paid')
      .reduce((sum, r) => sum + r.amount_idr, 0);
    return {
      paidIdr,
      remainingIdr: Math.max(0, payTargetPurchase.total_price_idr - paidIdr),
    };
  }, [payTargetPurchase, paymentsByPurchase]);

  return (
    <div className="space-y-6">
      {/* Top Metric Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">Borrowed Balance</p>
          <p className="mt-2 text-base sm:text-2xl font-bold text-slate-900 font-mono tabular-nums truncate">
            {formatIDR(totalOutstandingIdr)}
          </p>
          <p className="mt-1 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            {payingCount} {payingCount === 1 ? 'product' : 'products'} paying off
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">Total Settled</p>
          <p className="mt-2 text-base sm:text-2xl font-bold text-slate-900 font-mono tabular-nums truncate">
            {formatIDR(totalSettledAllIdr)}
          </p>
          <p className="mt-1 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            {payments.filter((p) => p.status === 'paid').length} paid entries
          </p>
        </div>

        <div className="col-span-2 sm:col-span-1 rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500">Purchase Completion</p>
          <p className="mt-2 text-lg sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {paidPurchaseCount} / {purchases.length} paid
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {fundingAccounts.length} funding accounts tracked
          </p>
        </div>
      </div>

      {/* Borrowed Account Owed Balances Strip */}
      <section className="rounded-2xl border border-slate-200 bg-white px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500">Remaining Owed by Borrowed Account</p>
          {accountBalances.length === 0 ? (
            <p className="mt-1 text-sm font-medium text-teal-700">
              All borrowed product purchases are currently paid in full.
            </p>
          ) : (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {accountBalances.map((acct) => (
                <span key={acct.name} className="text-slate-700">
                  <span className="font-semibold text-slate-900">{acct.name}</span>:{' '}
                  <span className="font-mono tabular-nums font-semibold text-amber-700">
                    {formatIDR(acct.remainingIdr)}
                  </span>{' '}
                  <span className="text-xs text-slate-500">
                    ({acct.activeCount} {acct.activeCount === 1 ? 'item' : 'items'})
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setAccountsModalOpen(true)}
          className="min-h-[44px] sm:min-h-[40px] w-full sm:w-auto px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 active:bg-slate-100 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Landmark className="w-4 h-4 text-slate-500" />
          <span>Funding Accounts ({fundingAccounts.length})</span>
        </button>
      </section>

      {/* Controls Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3">
          <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setViewMode('purchases')}
              className={`min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'purchases'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Purchase Tracker ({purchases.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('ledger')}
              className={`min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'ledger'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Payments ({payments.length})
            </button>
          </div>

          {viewMode === 'purchases' ? (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto no-scrollbar">
              {(
                [
                  {id: 'all', label: 'All'},
                  {id: 'paying', label: `Paying (${payingCount})`},
                  {id: 'paid', label: `Paid (${paidPurchaseCount})`},
                ] as {id: PurchaseStatusFilter; label: string}[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPurchaseFilter(tab.id)}
                  className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    purchaseFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto no-scrollbar">
              {(
                [
                  {id: 'all', label: 'All Types'},
                  {id: 'deposit', label: 'Deposit'},
                  {id: 'installment', label: 'Installment'},
                  {id: 'full', label: 'Full'},
                  {id: 'subscription', label: 'Subscription'},
                ] as {id: TypeFilter; label: string}[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTypeFilter(tab.id)}
                  className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    typeFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search product or account..."
              aria-label="Search purchases and payments"
              className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          {viewMode === 'ledger' && (
            <>
              <button
                type="button"
                onClick={handleExportCSV}
                aria-label="Export CSV"
                className="min-h-[44px] sm:min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingPayment(null);
                  setStandaloneForm(DEFAULT_STANDALONE_FORM);
                  setStandaloneError(null);
                  setStandaloneModalOpen(true);
                }}
                className="min-h-[44px] sm:min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                + Log Entry
              </button>
            </>
          )}

          <button
            type="button"
            onClick={openNewPurchaseModal}
            className="hidden lg:inline-flex min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Purchase</span>
          </button>
        </div>
      </div>

      {/* Main View */}
      {viewMode === 'purchases' ? (
        filteredPurchases.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <Receipt className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="mt-3 text-sm font-medium text-slate-900">No product purchases tracked yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Buy a product using a borrowed account, then log partial payments until paid in full.
            </p>
            <button
              type="button"
              onClick={openNewPurchaseModal}
              className="mt-4 inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Start First Purchase</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredPurchases.map(({purchase, linkedPayments, paidIdr, remainingIdr, pct}) => {
              const isExpanded = expandedPurchaseId === purchase.id;
              const isPaid = purchase.status === 'paid';
              return (
                <article
                  key={purchase.id}
                  className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
                >
                  <div className="p-4 sm:p-6">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h3 className="text-base font-semibold text-slate-900">
                            {purchase.product_name}
                          </h3>
                          <span
                            className={`text-xs font-medium inline-flex items-center gap-1 ${
                              isPaid ? 'text-teal-700' : 'text-amber-700'
                            }`}
                          >
                            {isPaid && <CheckCircle2 className="w-3.5 h-3.5" />}
                            {isPaid ? 'Paid in full' : 'Paying'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                          <span>
                            Borrowed from{' '}
                            <strong className="font-semibold text-slate-800">
                              {purchase.borrowed_from_name}
                            </strong>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Purchased {formatDateID(purchase.purchase_date)}</span>
                          {purchase.due_date && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Target payoff {formatDateID(purchase.due_date)}</span>
                            </>
                          )}
                          {purchase.merchant && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{purchase.merchant}</span>
                            </>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {!isPaid && (
                          <button
                            type="button"
                            onClick={() => openAddInstallmentModal(purchase, remainingIdr)}
                            className="flex-1 md:flex-initial min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 text-xs font-medium text-white hover:bg-teal-800 active:scale-[0.98] transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Payment</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditPurchaseModal(purchase)}
                          aria-label={`Edit ${purchase.product_name}`}
                          className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 md:border-transparent text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePurchase(purchase.id)}
                          aria-label={`Delete ${purchase.product_name}`}
                          className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 md:border-transparent text-slate-500 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Progress & Balances */}
                    <div className="mt-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs mb-2">
                        <span className="font-mono tabular-nums text-slate-700">
                          <strong className="text-sm text-slate-900">{formatIDR(paidIdr)}</strong>{' '}
                          paid of {formatIDR(purchase.total_price_idr)}
                        </span>
                        <span className="font-mono tabular-nums font-medium text-slate-700">
                          {isPaid ? (
                            <span className="text-teal-700">100% settled</span>
                          ) : (
                            <span>
                              {pct}% ·{' '}
                              <strong className="text-amber-700">
                                {formatIDR(remainingIdr)} remaining
                              </strong>
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isPaid ? 'bg-teal-600' : 'bg-slate-900'
                          }`}
                          style={{width: `${pct}%`}}
                        />
                      </div>
                    </div>

                    {/* Footer Expand Toggle */}
                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPurchaseId(isExpanded ? null : purchase.id)
                        }
                        className="min-h-[36px] inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                        <span>
                          {linkedPayments.length}{' '}
                          {linkedPayments.length === 1 ? 'payment recorded' : 'payments recorded'}
                        </span>
                      </button>

                      {purchase.notes && (
                        <span className="text-xs text-slate-400 truncate max-w-md">
                          {purchase.notes}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Expanded Payment History */}
                  {isExpanded && (
                    <div className="border-t border-slate-100 bg-slate-50/50">
                      {linkedPayments.length === 0 ? (
                        <div className="px-6 py-4 flex items-center justify-between text-xs text-slate-500">
                          <span>No repayments recorded yet for this purchase.</span>
                          {!isPaid && (
                            <button
                              type="button"
                              onClick={() => openAddInstallmentModal(purchase, remainingIdr)}
                              className="text-teal-700 font-medium hover:underline"
                            >
                              Record first payment
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {linkedPayments.map((rec, idx) => (
                            <div
                              key={rec.id}
                              className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-slate-800">
                                  <span className="font-mono text-slate-500 mr-2">
                                    #{linkedPayments.length - idx}
                                  </span>
                                  <span className="capitalize">{rec.payment_type}</span>
                                  <span aria-hidden="true"> · </span>
                                  <span className="font-mono tabular-nums">
                                    {formatDateID(rec.payment_date)}
                                  </span>
                                  <span aria-hidden="true"> · </span>
                                  <span>{rec.payment_method}</span>
                                  {rec.reference_code && (
                                    <>
                                      <span aria-hidden="true"> · </span>
                                      <span className="font-mono text-slate-500">
                                        {rec.reference_code}
                                      </span>
                                    </>
                                  )}
                                </p>
                                {rec.notes && <p className="mt-0.5 text-slate-500">{rec.notes}</p>}
                              </div>

                              <div className="flex items-center gap-3 shrink-0">
                                <span
                                  className={`font-medium ${
                                    rec.status === 'paid' ? 'text-teal-700' : 'text-amber-700'
                                  }`}
                                >
                                  {rec.status === 'paid' ? 'Paid' : 'Pending'}
                                </span>
                                <span className="font-mono tabular-nums font-semibold text-slate-900">
                                  {formatIDR(rec.amount_idr)}
                                </span>
                                {rec.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => onUpdatePayment(rec.id, {status: 'paid'})}
                                    className="px-2.5 py-1 rounded-lg bg-teal-700 text-white font-medium hover:bg-teal-800"
                                  >
                                    Confirm
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditPaymentModal(rec)}
                                  aria-label="Edit payment entry"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-200/60"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeletePayment(rec.id)}
                                  aria-label="Delete payment entry"
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : filteredPayments.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <Receipt className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="mt-3 text-sm font-medium text-slate-900">No payment records found</p>
          <p className="mt-1 text-xs text-slate-500">
            Payments recorded on purchases, subscriptions, and wishlist items appear here.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          {/* Mobile Payment Records List */}
          <div className="md:hidden divide-y divide-slate-100">
            {filteredPayments.map((rec) => (
              <div key={rec.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{rec.product_name}</p>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      <span className="capitalize">{rec.payment_type}</span> · {rec.payment_method}
                      {rec.merchant ? ` · ${rec.merchant}` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-mono tabular-nums font-semibold text-slate-900">
                      {formatIDR(rec.amount_idr)}
                    </p>
                    <p
                      className={`mt-0.5 text-[11px] font-medium ${
                        rec.status === 'paid' ? 'text-teal-700' : 'text-amber-700'
                      }`}
                    >
                      {rec.status === 'paid' ? 'Paid' : 'Pending'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="font-mono tabular-nums">{formatDateID(rec.payment_date)}</span>
                  {rec.reference_code && (
                    <span className="font-mono truncate max-w-[160px]">{rec.reference_code}</span>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  {rec.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => onUpdatePayment(rec.id, {status: 'paid'})}
                      className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 text-xs font-medium text-white hover:bg-teal-800 active:scale-[0.98] transition-all"
                    >
                      Mark Paid
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditPaymentModal(rec)}
                    aria-label={`Edit payment for ${rec.product_name}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 active:bg-slate-100"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePayment(rec.id)}
                    aria-label={`Delete payment for ${rec.product_name}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-rose-600 active:bg-rose-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-medium text-slate-500">
                  <th className="py-3.5 px-6">Product &amp; Merchant</th>
                  <th className="py-3.5 px-4">Type &amp; Method</th>
                  <th className="py-3.5 px-4">Date</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Amount (IDR)</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredPayments.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-4 px-6">
                      <p className="font-semibold text-slate-900">{rec.product_name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {rec.category}
                        {rec.merchant ? ` · ${rec.merchant}` : ''}
                        {rec.reference_code ? ` · ${rec.reference_code}` : ''}
                      </p>
                      {rec.notes && <p className="mt-0.5 text-xs text-slate-400">{rec.notes}</p>}
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-600">
                      <span className="capitalize font-medium text-slate-800">{rec.payment_type}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{rec.payment_method}</span>
                    </td>
                    <td className="py-4 px-4 text-xs font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateID(rec.payment_date)}
                    </td>
                    <td className="py-4 px-4 text-xs font-medium whitespace-nowrap">
                      <span className={rec.status === 'paid' ? 'text-teal-700' : 'text-amber-700'}>
                        {rec.status === 'paid' ? 'Paid' : 'Pending'}
                      </span>
                    </td>
                    <td className="py-4 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatIDR(rec.amount_idr)}
                    </td>
                    <td className="py-4 px-6">
                      <div className="flex items-center justify-end gap-1.5">
                        {rec.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => onUpdatePayment(rec.id, {status: 'paid'})}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-teal-700 text-xs font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
                          >
                            Mark Paid
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditPaymentModal(rec)}
                          aria-label={`Edit payment for ${rec.product_name}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePayment(rec.id)}
                          aria-label={`Delete payment for ${rec.product_name}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* New / Edit Borrowed Purchase Modal */}
      <ModalSheet
        open={purchaseModalOpen}
        onClose={closePurchaseModal}
        title={editingPurchase ? 'Edit Product Purchase' : 'New Product Purchase'}
        subtitle="Buy a product using funds borrowed from an account, then pay it down over time."
      >
        <form onSubmit={handleSavePurchase} className="space-y-4">
          {purchaseError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {purchaseError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Product / Stuff Name
            </label>
            <input
              type="text"
              required
              value={purchaseForm.product_name}
              onChange={(e) => setPurchaseForm((f) => ({...f, product_name: e.target.value}))}
              placeholder="e.g. MacBook Air M3, Sony Headphones"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Total Product Price (IDR)
              </label>
              <input
                type="number"
                required
                min={1000}
                step={1000}
                value={purchaseForm.total_price_idr}
                onChange={(e) => setPurchaseForm((f) => ({...f, total_price_idr: e.target.value}))}
                placeholder="11499000"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Account Borrowed From
              </label>
              <select
                value={purchaseForm.funding_account_id}
                onChange={(e) =>
                  setPurchaseForm((f) => ({...f, funding_account_id: e.target.value}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                {fundingAccounts.map((acct) => (
                  <option key={acct.id} value={acct.id}>
                    {acct.name}
                  </option>
                ))}
                <option value="__custom__">+ Enter custom account name</option>
              </select>
            </div>
          </div>

          {(purchaseForm.funding_account_id === '__custom__' ||
            fundingAccounts.length === 0) && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Custom Funding Account Name
              </label>
              <input
                type="text"
                required
                value={purchaseForm.custom_account_name}
                onChange={(e) =>
                  setPurchaseForm((f) => ({...f, custom_account_name: e.target.value}))
                }
                placeholder="e.g. Mandiri Savings, Business Account..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Merchant</label>
              <input
                type="text"
                value={purchaseForm.merchant}
                onChange={(e) => setPurchaseForm((f) => ({...f, merchant: e.target.value}))}
                placeholder="iBox, Tokopedia, IKEA..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Category</label>
              <input
                type="text"
                value={purchaseForm.category}
                onChange={(e) => setPurchaseForm((f) => ({...f, category: e.target.value}))}
                placeholder="Tech & Gear, Home Office..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Purchase Date
              </label>
              <input
                type="date"
                required
                value={purchaseForm.purchase_date}
                onChange={(e) => setPurchaseForm((f) => ({...f, purchase_date: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Target Payoff Date (Optional)
              </label>
              <input
                type="date"
                value={purchaseForm.due_date}
                onChange={(e) => setPurchaseForm((f) => ({...f, due_date: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
          </div>

          {!editingPurchase && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <p className="text-xs font-semibold text-slate-800">
                Initial Payment (Optional)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    First Payment Amount (IDR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={purchaseForm.initial_payment_idr}
                    onChange={(e) =>
                      setPurchaseForm((f) => ({...f, initial_payment_idr: e.target.value}))
                    }
                    placeholder="0"
                    className="w-full min-h-[42px] px-3 py-1.5 text-sm font-mono tabular-nums rounded-xl border border-slate-200 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Repayment Method
                  </label>
                  <input
                    type="text"
                    value={purchaseForm.initial_payment_method}
                    onChange={(e) =>
                      setPurchaseForm((f) => ({...f, initial_payment_method: e.target.value}))
                    }
                    placeholder="BCA Transfer, GoPay..."
                    className="w-full min-h-[42px] px-3 py-1.5 text-sm rounded-xl border border-slate-200 bg-white text-slate-900"
                  />
                </div>
              </div>
            </div>
          )}

          {!editingPurchase && wishlistItems.filter((w) => w.status !== 'purchased').length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Link Wishlist Item (Optional)
              </label>
              <select
                value={purchaseForm.wishlist_item_id}
                onChange={(e) => {
                  const val = e.target.value;
                  const match = wishlistItems.find((w) => String(w.id) === val);
                  setPurchaseForm((f) => ({
                    ...f,
                    wishlist_item_id: val,
                    product_name: match && !f.product_name ? match.name : f.product_name,
                    total_price_idr:
                      match && !f.total_price_idr
                        ? String(match.target_price_idr)
                        : f.total_price_idr,
                    merchant: match && !f.merchant ? match.merchant : f.merchant,
                  }));
                }}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900"
              >
                <option value="">None</option>
                {wishlistItems
                  .filter((w) => w.status !== 'purchased')
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatIDR(w.target_price_idr)})
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes</label>
            <input
              type="text"
              value={purchaseForm.notes}
              onChange={(e) => setPurchaseForm((f) => ({...f, notes: e.target.value}))}
              placeholder="Repayment plan or product details"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={closePurchaseModal}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingPurchase ? 'Save Changes' : 'Create Purchase'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Add Payment Toward Purchase Modal */}
      <ModalSheet
        open={payTargetPurchase !== null}
        onClose={() => setPayTargetPurchase(null)}
        title="Add Payment Toward Purchase"
        subtitle={
          payTargetPurchase
            ? `${payTargetPurchase.product_name} · Borrowed from ${payTargetPurchase.borrowed_from_name}`
            : undefined
        }
      >
        {payTargetPurchase && (
          <form onSubmit={handleSaveInstallment} className="space-y-4">
            {installmentError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                {installmentError}
              </div>
            )}

            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4 flex items-center justify-between text-xs">
              <div>
                <p className="text-slate-500">Paid So Far</p>
                <p className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatIDR(payTargetStats.paidIdr)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-slate-500">Remaining to Paid</p>
                <p className="mt-0.5 text-base font-bold font-mono tabular-nums text-amber-700">
                  {formatIDR(payTargetStats.remainingIdr)}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Payment Amount (IDR)
              </label>
              <input
                type="number"
                required
                min={1}
                step={1000}
                value={installmentForm.amount_idr}
                onChange={(e) =>
                  setInstallmentForm((f) => ({...f, amount_idr: e.target.value}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
              {payTargetStats.remainingIdr > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {[
                    {label: '25%', val: Math.round(payTargetStats.remainingIdr * 0.25)},
                    {label: '50%', val: Math.round(payTargetStats.remainingIdr * 0.5)},
                    {label: 'Pay Remaining', val: payTargetStats.remainingIdr},
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() =>
                        setInstallmentForm((f) => ({...f, amount_idr: String(Math.max(1000, opt.val))}))
                      }
                      className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-medium ${
                        opt.label === 'Pay Remaining'
                          ? 'border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label} ({formatIDR(opt.val)})
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Payment Date
                </label>
                <input
                  type="date"
                  required
                  value={installmentForm.payment_date}
                  onChange={(e) =>
                    setInstallmentForm((f) => ({...f, payment_date: e.target.value}))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Payment Method
                </label>
                <input
                  type="text"
                  value={installmentForm.payment_method}
                  onChange={(e) =>
                    setInstallmentForm((f) => ({...f, payment_method: e.target.value}))
                  }
                  placeholder="BCA Transfer, GoPay..."
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Payment Type
                </label>
                <select
                  value={installmentForm.payment_type}
                  onChange={(e) =>
                    setInstallmentForm((f) => ({
                      ...f,
                      payment_type: e.target.value as PaymentType,
                    }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900"
                >
                  <option value="installment">Installment</option>
                  <option value="deposit">Deposit (DP)</option>
                  <option value="full">Final Settlement</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Reference Code
                </label>
                <input
                  type="text"
                  value={installmentForm.reference_code}
                  onChange={(e) =>
                    setInstallmentForm((f) => ({...f, reference_code: e.target.value}))
                  }
                  placeholder="TRF-001"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes</label>
              <input
                type="text"
                value={installmentForm.notes}
                onChange={(e) =>
                  setInstallmentForm((f) => ({...f, notes: e.target.value}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPayTargetPurchase(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {saving ? 'Recording...' : 'Record Payment'}
              </button>
            </div>
          </form>
        )}
      </ModalSheet>

      {/* Manage Funding Accounts Modal */}
      <ModalSheet
        open={accountsModalOpen}
        onClose={() => setAccountsModalOpen(false)}
        title="Funding Accounts"
        subtitle="Manage accounts you borrow from when purchasing products."
      >
        <div className="space-y-5">
          <form onSubmit={handleAddAccount} className="space-y-3 pb-4 border-b border-slate-100">
            {acctError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-800">
                {acctError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Name
                </label>
                <input
                  type="text"
                  required
                  value={newAcctForm.name}
                  onChange={(e) => setNewAcctForm((f) => ({...f, name: e.target.value}))}
                  placeholder="e.g. Mandiri Savings"
                  className="w-full min-h-[42px] px-3 py-1.5 text-sm rounded-xl border border-slate-200 text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
                <select
                  value={newAcctForm.account_type}
                  onChange={(e) =>
                    setNewAcctForm((f) => ({
                      ...f,
                      account_type: e.target.value as FundingAccountType,
                    }))
                  }
                  className="w-full min-h-[42px] px-3 py-1.5 text-sm rounded-xl border border-slate-200 bg-white text-slate-900"
                >
                  <option value="savings">Savings Reserve</option>
                  <option value="credit_card">Credit Card</option>
                  <option value="paylater">PayLater</option>
                  <option value="personal_loan">Personal / Family Loan</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[42px] rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              Add Funding Account
            </button>
          </form>

          <div className="divide-y divide-slate-100">
            {fundingAccounts.map((acct) => (
              <div key={acct.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">{acct.name}</p>
                  <p className="text-xs text-slate-500 capitalize">
                    {acct.account_type.replace('_', ' ')}
                    {acct.notes ? ` · ${acct.notes}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteFundingAccount(acct.id)}
                  aria-label={`Delete ${acct.name}`}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </ModalSheet>

      {/* Standalone / Edit Payment Entry Modal */}
      <ModalSheet
        open={standaloneModalOpen}
        onClose={() => {
          setStandaloneModalOpen(false);
          setEditingPayment(null);
        }}
        title={editingPayment ? 'Edit Payment Record' : 'Log Standalone Payment'}
        subtitle="Record or update an individual IDR payment entry."
      >
        <form onSubmit={handleSaveStandalone} className="space-y-4">
          {standaloneError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {standaloneError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Product Name</label>
            <input
              type="text"
              required
              value={standaloneForm.product_name}
              onChange={(e) =>
                setStandaloneForm((f) => ({...f, product_name: e.target.value}))
              }
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Amount (IDR)
              </label>
              <input
                type="number"
                required
                min={1}
                value={standaloneForm.amount_idr}
                onChange={(e) =>
                  setStandaloneForm((f) => ({...f, amount_idr: e.target.value}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Payment Date
              </label>
              <input
                type="date"
                required
                value={standaloneForm.payment_date}
                onChange={(e) =>
                  setStandaloneForm((f) => ({...f, payment_date: e.target.value}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Type</label>
              <select
                value={standaloneForm.payment_type}
                onChange={(e) =>
                  setStandaloneForm((f) => ({
                    ...f,
                    payment_type: e.target.value as PaymentType,
                  }))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900"
              >
                <option value="full">Full Payment</option>
                <option value="installment">Installment</option>
                <option value="deposit">Deposit (DP)</option>
                <option value="subscription">Subscription</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Status</label>
              <select
                value={standaloneForm.status}
                onChange={(e) =>
                  setStandaloneForm((f) => ({...f, status: e.target.value as PaymentStatus}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900"
              >
                <option value="paid">Paid</option>
                <option value="pending">Pending</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Payment Method
              </label>
              <input
                type="text"
                value={standaloneForm.payment_method}
                onChange={(e) =>
                  setStandaloneForm((f) => ({...f, payment_method: e.target.value}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Reference</label>
              <input
                type="text"
                value={standaloneForm.reference_code}
                onChange={(e) =>
                  setStandaloneForm((f) => ({...f, reference_code: e.target.value}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes</label>
            <input
              type="text"
              value={standaloneForm.notes}
              onChange={(e) => setStandaloneForm((f) => ({...f, notes: e.target.value}))}
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setStandaloneModalOpen(false);
                setEditingPayment(null);
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Payment'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
};

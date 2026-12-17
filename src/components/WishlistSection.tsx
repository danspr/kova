import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Pencil,
  Plus,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Wallet,
} from 'lucide-react';
import type {
  FundingAccount,
  WishlistAllocation,
  WishlistItem,
  WishlistPriority,
  WishlistStatus,
} from '../types/kova';
import {formatDateID, formatIDR, safeExternalHref, todayISO} from '../utils/format';
import {ModalSheet} from './ModalSheet';

interface WishlistSectionProps {
  items: WishlistItem[];
  allocations: WishlistAllocation[];
  fundingAccounts: FundingAccount[];
  monthlyBudgetIdr: number;
  onUpdateBudgetPool: (newBudgetIdr: number) => Promise<void>;
  onCreate: (payload: {
    name: string;
    category: string;
    target_price_idr: number;
    allocated_budget_idr: number;
    priority: WishlistPriority;
    target_date: string | null;
    merchant: string;
    product_url: string;
    notes: string;
  }) => Promise<void>;
  onUpdate: (id: number, payload: Partial<WishlistItem>) => Promise<void>;
  onAllocate: (id: number, amount_idr: number, note: string) => Promise<void>;
  onPurchase: (
    id: number,
    payload: {
      amount_idr: number;
      initial_payment_idr: number;
      funding_account_id: number | null;
      payment_date: string;
      payment_method: string;
      reference_code: string;
      notes: string;
    }
  ) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  externalAddOpen: boolean;
  setExternalAddOpen: (open: boolean) => void;
  externalAllocateTarget: WishlistItem | null;
  setExternalAllocateTarget: (item: WishlistItem | null) => void;
}

type WishlistFilter = 'all' | WishlistStatus;

const DEFAULT_WISH_FORM = {
  name: '',
  category: 'Tech & Gear',
  target_price_idr: '',
  allocated_budget_idr: '0',
  priority: 'medium' as WishlistPriority,
  target_date: '',
  merchant: '',
  product_url: '',
  notes: '',
};

export const WishlistSection: React.FC<WishlistSectionProps> = ({
  items,
  allocations,
  fundingAccounts,
  monthlyBudgetIdr,
  onUpdateBudgetPool,
  onCreate,
  onUpdate,
  onAllocate,
  onPurchase,
  onDelete,
  externalAddOpen,
  setExternalAddOpen,
  externalAllocateTarget,
  setExternalAllocateTarget,
}) => {
  const [filter, setFilter] = useState<WishlistFilter>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<WishlistItem | null>(null);
  const [form, setForm] = useState(DEFAULT_WISH_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Budget pool modal
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [budgetInput, setBudgetInput] = useState(String(monthlyBudgetIdr));

  // Allocate budget modal
  const [allocAmount, setAllocAmount] = useState('');
  const [allocNote, setAllocNote] = useState('');
  const [allocError, setAllocError] = useState<string | null>(null);

  // Purchase modal
  const [purchaseTarget, setPurchaseTarget] = useState<WishlistItem | null>(null);
  const [purchaseForm, setPurchaseForm] = useState({
    amount_idr: '',
    initial_payment_idr: '',
    funding_account_id: '',
    payment_date: todayISO(),
    payment_method: 'BCA Transfer',
    reference_code: '',
    notes: '',
  });

  const itemModalOpen = externalAddOpen || editing !== null;

  const activeItems = items.filter((w) => w.status !== 'purchased');
  const totalAllocated = activeItems.reduce((sum, w) => sum + w.allocated_budget_idr, 0);
  const totalTarget = activeItems.reduce((sum, w) => sum + w.target_price_idr, 0);
  const remainingPool = Math.max(0, monthlyBudgetIdr - totalAllocated);
  const poolPct = monthlyBudgetIdr > 0 ? Math.min(100, Math.round((totalAllocated / monthlyBudgetIdr) * 100)) : 0;

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (q) {
        const hay = `${item.name} ${item.category} ${item.merchant}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filter, search]);

  const openCreateModal = () => {
    setEditing(null);
    setForm(DEFAULT_WISH_FORM);
    setFormError(null);
    setExternalAddOpen(true);
  };

  const openEditModal = (item: WishlistItem) => {
    setExternalAddOpen(false);
    setEditing(item);
    setForm({
      name: item.name,
      category: item.category,
      target_price_idr: String(item.target_price_idr),
      allocated_budget_idr: String(item.allocated_budget_idr),
      priority: item.priority,
      target_date: item.target_date || '',
      merchant: item.merchant,
      product_url: item.product_url,
      notes: item.notes,
    });
    setFormError(null);
  };

  const closeItemModal = () => {
    setExternalAddOpen(false);
    setEditing(null);
    setFormError(null);
  };

  const openAllocateModal = (item: WishlistItem) => {
    setExternalAllocateTarget(item);
    const gap = Math.max(0, item.target_price_idr - item.allocated_budget_idr);
    setAllocAmount(gap > 0 ? String(Math.min(gap, 1000000)) : '500000');
    setAllocNote('');
    setAllocError(null);
  };

  const openPurchaseModal = (item: WishlistItem) => {
    setPurchaseTarget(item);
    setPurchaseForm({
      amount_idr: String(item.target_price_idr),
      initial_payment_idr: String(item.allocated_budget_idr > 0 ? Math.min(item.allocated_budget_idr, item.target_price_idr) : item.target_price_idr),
      funding_account_id: '',
      payment_date: todayISO(),
      payment_method: 'BCA Transfer',
      reference_code: '',
      notes: `Purchased ${item.name} from wishlist`,
    });
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetPrice = Number(form.target_price_idr);
    const initialAlloc = Number(form.allocated_budget_idr || 0);
    if (!form.name.trim()) {
      setFormError('Product name is required.');
      return;
    }
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
      setFormError('Target price must be a positive IDR amount.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await onUpdate(editing.id, {
          name: form.name.trim(),
          category: form.category.trim() || 'Tech & Gear',
          target_price_idr: Math.round(targetPrice),
          priority: form.priority,
          target_date: form.target_date || null,
          merchant: form.merchant.trim(),
          product_url: form.product_url.trim(),
          notes: form.notes.trim(),
        });
      } else {
        await onCreate({
          name: form.name.trim(),
          category: form.category.trim() || 'Tech & Gear',
          target_price_idr: Math.round(targetPrice),
          allocated_budget_idr: Number.isFinite(initialAlloc) && initialAlloc >= 0 ? Math.round(initialAlloc) : 0,
          priority: form.priority,
          target_date: form.target_date || null,
          merchant: form.merchant.trim(),
          product_url: form.product_url.trim(),
          notes: form.notes.trim(),
        });
      }
      closeItemModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save wishlist item.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBudgetPool = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(budgetInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setSaving(true);
    try {
      await onUpdateBudgetPool(Math.round(parsed));
      setBudgetModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleAllocateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!externalAllocateTarget) return;
    const amt = Number(allocAmount);
    if (!Number.isFinite(amt) || Math.round(amt) === 0) {
      setAllocError('Enter a non-zero IDR amount to allocate or withdraw.');
      return;
    }
    setSaving(true);
    setAllocError(null);
    try {
      await onAllocate(externalAllocateTarget.id, Math.round(amt), allocNote.trim());
      setExternalAllocateTarget(null);
    } catch (err) {
      setAllocError(err instanceof Error ? err.message : 'Failed to allocate budget.');
    } finally {
      setSaving(false);
    }
  };

  const handlePurchaseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purchaseTarget) return;
    const amt = Number(purchaseForm.amount_idr);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const initialPaid = purchaseForm.funding_account_id
      ? Number(purchaseForm.initial_payment_idr || 0)
      : amt;
    setSaving(true);
    try {
      await onPurchase(purchaseTarget.id, {
        amount_idr: Math.round(amt),
        initial_payment_idr: Number.isFinite(initialPaid) && initialPaid >= 0 ? Math.round(initialPaid) : 0,
        funding_account_id: purchaseForm.funding_account_id ? Number(purchaseForm.funding_account_id) : null,
        payment_date: purchaseForm.payment_date,
        payment_method: purchaseForm.payment_method.trim() || 'BCA Transfer',
        reference_code: purchaseForm.reference_code.trim(),
        notes: purchaseForm.notes.trim(),
      });
      setPurchaseTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const targetAllocations = externalAllocateTarget
    ? allocations.filter((a) => a.wishlist_item_id === externalAllocateTarget.id).slice(0, 5)
    : [];

  return (
    <div className="space-y-6">
      {/* Wishlist Budget Pool Overview */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500">Wishlist Budget Pool</p>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatIDR(totalAllocated)}
              </span>
              <span className="text-sm text-slate-500 font-mono tabular-nums">
                allocated of {formatIDR(monthlyBudgetIdr)} pool
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setBudgetInput(String(monthlyBudgetIdr));
              setBudgetModalOpen(true);
            }}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <SlidersHorizontal className="w-4 h-4 text-slate-500" />
            <span>Adjust Budget Pool</span>
          </button>
        </div>

        <div className="mt-4 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-teal-600 transition-all"
            style={{width: `${poolPct}%`}}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
          <span>{remainingPool > 0 ? `${formatIDR(remainingPool)} available to allocate` : 'Budget pool fully allocated'}</span>
          <span>Total needed for active items: {formatIDR(totalTarget)}</span>
        </div>
      </section>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto no-scrollbar">
          {(
            [
              {id: 'all', label: `All (${items.length})`},
              {id: 'ready', label: `Ready (${items.filter((i) => i.status === 'ready').length})`},
              {id: 'saving', label: `Saving (${items.filter((i) => i.status === 'saving').length})`},
              {id: 'purchased', label: `Purchased (${items.filter((i) => i.status === 'purchased').length})`},
            ] as {id: WishlistFilter; label: string}[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search wishlist..."
              aria-label="Search wishlist"
              className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="hidden lg:inline-flex min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Wishlist</span>
          </button>
        </div>
      </div>

      {/* Wishlist Cards Grid */}
      {filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <Wallet className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="mt-3 text-sm font-medium text-slate-900">No wishlist products here</p>
          <p className="mt-1 text-xs text-slate-500">
            Add products with their target IDR prices and allocate budget gradually.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add Wishlist Item</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredItems.map((item) => {
            const pct = Math.min(100, Math.round((item.allocated_budget_idr / item.target_price_idr) * 100));
            const remaining = Math.max(0, item.target_price_idr - item.allocated_budget_idr);
            const href = safeExternalHref(item.product_url);
            return (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 sm:p-6"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-900 leading-snug">
                        {item.name}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span>{item.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{item.priority} priority</span>
                        {item.merchant && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.merchant}</span>
                          </>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {href && (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open link for ${item.name}`}
                          className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        aria-label={`Edit ${item.name}`}
                        className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(item.id)}
                        aria-label={`Delete ${item.name}`}
                        className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Budget Progress */}
                  <div className="mt-5">
                    <div className="flex items-baseline justify-between text-xs mb-2">
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {formatIDR(item.allocated_budget_idr)}{' '}
                        <span className="font-normal text-slate-500">
                          / {formatIDR(item.target_price_idr)}
                        </span>
                      </span>
                      <span
                        className={`font-medium tabular-nums ${
                          item.status === 'purchased'
                            ? 'text-slate-600'
                            : item.status === 'ready'
                            ? 'text-teal-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {item.status === 'purchased'
                          ? 'Purchased'
                          : item.status === 'ready'
                          ? '100% Funded · Ready'
                          : `${pct}% · ${formatIDR(remaining)} left`}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          item.status === 'purchased'
                            ? 'bg-slate-400'
                            : item.status === 'ready'
                            ? 'bg-teal-600'
                            : 'bg-slate-900'
                        }`}
                        style={{width: `${pct}%`}}
                      />
                    </div>
                  </div>

                  {(item.notes || item.target_date) && (
                    <p className="mt-3 text-xs text-slate-500">
                      {item.target_date ? `Target: ${formatDateID(item.target_date)}` : ''}
                      {item.target_date && item.notes ? ' · ' : ''}
                      {item.notes}
                    </p>
                  )}
                </div>

                {/* Action Footer */}
                <div className="mt-4 sm:mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-2.5">
                  {item.status === 'purchased' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Purchase recorded in ledger</span>
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => openAllocateModal(item)}
                        className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
                      >
                        Allocate Budget
                      </button>
                      <button
                        type="button"
                        onClick={() => openPurchaseModal(item)}
                        className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium active:scale-[0.98] transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                          item.status === 'ready'
                            ? 'bg-teal-700 text-white hover:bg-teal-800'
                            : 'bg-slate-900 text-white hover:bg-slate-800'
                        }`}
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        <span>Record Purchase</span>
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Wishlist Item Modal */}
      <ModalSheet
        open={itemModalOpen}
        onClose={closeItemModal}
        title={editing ? 'Edit Wishlist Product' : 'Add Wishlist Product'}
        subtitle="Set a target price in IDR and allocate budget over time."
      >
        <form onSubmit={handleSaveItem} className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Product Name</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({...f, name: e.target.value}))}
              placeholder="e.g. Sony WH-1000XM5"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Category</label>
              <input
                type="text"
                value={form.category}
                onChange={(e) => setForm((f) => ({...f, category: e.target.value}))}
                placeholder="Tech & Gear, Audio..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Priority</label>
              <select
                value={form.priority}
                onChange={(e) =>
                  setForm((f) => ({...f, priority: e.target.value as WishlistPriority}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Target Price (IDR)
              </label>
              <input
                type="number"
                required
                min={1000}
                step={1000}
                value={form.target_price_idr}
                onChange={(e) => setForm((f) => ({...f, target_price_idr: e.target.value}))}
                placeholder="4999000"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            {!editing && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Initial Budget (IDR)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={form.allocated_budget_idr}
                  onChange={(e) => setForm((f) => ({...f, allocated_budget_idr: e.target.value}))}
                  placeholder="0"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Target Date</label>
              <input
                type="date"
                value={form.target_date}
                onChange={(e) => setForm((f) => ({...f, target_date: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Merchant / Store</label>
              <input
                type="text"
                value={form.merchant}
                onChange={(e) => setForm((f) => ({...f, merchant: e.target.value}))}
                placeholder="Tokopedia, iBox, Blibli..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Product URL</label>
              <input
                type="url"
                value={form.product_url}
                onChange={(e) => setForm((f) => ({...f, product_url: e.target.value}))}
                placeholder="https://..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes</label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm((f) => ({...f, notes: e.target.value}))}
              placeholder="Color, specs, or promo details"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={closeItemModal}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add to Wishlist'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Allocate Budget Modal */}
      <ModalSheet
        open={externalAllocateTarget !== null}
        onClose={() => setExternalAllocateTarget(null)}
        title="Allocate Wishlist Budget"
        subtitle={
          externalAllocateTarget
            ? `${externalAllocateTarget.name} · Target ${formatIDR(externalAllocateTarget.target_price_idr)}`
            : undefined
        }
      >
        {externalAllocateTarget && (
          <form onSubmit={handleAllocateSubmit} className="space-y-4">
            {allocError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                {allocError}
              </div>
            )}

            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4 flex items-center justify-between text-xs">
              <div>
                <p className="text-slate-500">Currently Allocated</p>
                <p className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatIDR(externalAllocateTarget.allocated_budget_idr)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-slate-500">Remaining Gap</p>
                <p className="mt-0.5 text-base font-bold font-mono tabular-nums text-teal-700">
                  {formatIDR(
                    Math.max(
                      0,
                      externalAllocateTarget.target_price_idr - externalAllocateTarget.allocated_budget_idr
                    )
                  )}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Amount to Allocate (IDR)
              </label>
              <input
                type="number"
                required
                value={allocAmount}
                onChange={(e) => setAllocAmount(e.target.value)}
                placeholder="500000"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {[250000, 500000, 1000000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAllocAmount(String(preset))}
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-200 text-xs font-mono text-slate-700 hover:bg-slate-50"
                  >
                    +{formatIDR(preset)}
                  </button>
                ))}
                {externalAllocateTarget.target_price_idr > externalAllocateTarget.allocated_budget_idr && (
                  <button
                    type="button"
                    onClick={() =>
                      setAllocAmount(
                        String(
                          externalAllocateTarget.target_price_idr -
                            externalAllocateTarget.allocated_budget_idr
                        )
                      )
                    }
                    className="min-h-[34px] px-3 py-1 rounded-lg border border-teal-200 bg-teal-50 text-xs font-medium text-teal-800 hover:bg-teal-100"
                  >
                    Fill Remaining
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Allocation Note
              </label>
              <input
                type="text"
                value={allocNote}
                onChange={(e) => setAllocNote(e.target.value)}
                placeholder="e.g. Monthly salary slice"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>

            {targetAllocations.length > 0 && (
              <div className="pt-2 border-t border-slate-100">
                <p className="text-xs font-medium text-slate-500 mb-2">Recent Allocations</p>
                <div className="space-y-1.5">
                  {targetAllocations.map((a) => (
                    <div key={a.id} className="flex items-center justify-between text-xs text-slate-600">
                      <span className="truncate pr-3">
                        {formatDateID(a.allocated_at)} · {a.note}
                      </span>
                      <span className="font-mono tabular-nums font-medium text-slate-900 shrink-0">
                        {a.amount_idr >= 0 ? '+' : ''}
                        {formatIDR(a.amount_idr)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setExternalAllocateTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
              >
                {saving ? 'Updating...' : 'Save Allocation'}
              </button>
            </div>
          </form>
        )}
      </ModalSheet>

      {/* Adjust Budget Pool Modal */}
      <ModalSheet
        open={budgetModalOpen}
        onClose={() => setBudgetModalOpen(false)}
        title="Adjust Wishlist Budget Pool"
        subtitle="Set the total IDR budget you want to allocate across wishlist goals."
      >
        <form onSubmit={handleSaveBudgetPool} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Total Budget Pool (IDR)
            </label>
            <input
              type="number"
              required
              min={100000}
              step={100000}
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setBudgetModalOpen(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Pool'}
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Record Purchase Modal */}
      <ModalSheet
        open={purchaseTarget !== null}
        onClose={() => setPurchaseTarget(null)}
        title="Record Product Purchase"
        subtitle={purchaseTarget ? `Log final payment for ${purchaseTarget.name}` : undefined}
      >
        <form onSubmit={handlePurchaseSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Purchase Price (IDR)
              </label>
              <input
                type="number"
                required
                min={1000}
                value={purchaseForm.amount_idr}
                onChange={(e) => setPurchaseForm((f) => ({...f, amount_idr: e.target.value}))}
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
                value={purchaseForm.payment_date}
                onChange={(e) => setPurchaseForm((f) => ({...f, payment_date: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
          </div>

          {fundingAccounts.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Source Account (If Borrowed)
                </label>
                <select
                  value={purchaseForm.funding_account_id}
                  onChange={(e) =>
                    setPurchaseForm((f) => ({...f, funding_account_id: e.target.value}))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900"
                >
                  <option value="">Paid outright (no borrowing)</option>
                  {fundingAccounts.map((acct) => (
                    <option key={acct.id} value={acct.id}>
                      Borrow from {acct.name}
                    </option>
                  ))}
                </select>
              </div>
              {purchaseForm.funding_account_id && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Initial Repayment (IDR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={purchaseForm.initial_payment_idr}
                    onChange={(e) =>
                      setPurchaseForm((f) => ({...f, initial_payment_idr: e.target.value}))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900"
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Payment Method
              </label>
              <input
                type="text"
                value={purchaseForm.payment_method}
                onChange={(e) => setPurchaseForm((f) => ({...f, payment_method: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Invoice / Reference
              </label>
              <input
                type="text"
                value={purchaseForm.reference_code}
                onChange={(e) => setPurchaseForm((f) => ({...f, reference_code: e.target.value}))}
                placeholder="Optional receipt ID"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes</label>
            <input
              type="text"
              value={purchaseForm.notes}
              onChange={(e) => setPurchaseForm((f) => ({...f, notes: e.target.value}))}
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPurchaseTarget(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {saving ? 'Recording...' : 'Confirm Purchase'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
};

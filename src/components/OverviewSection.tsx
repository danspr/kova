import React, {useState} from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  Plus,
  Wallet,
} from 'lucide-react';
import type {KovaDashboardPayload, PaymentRecord, Subscription, WishlistItem} from '../types/kova';
import {
  formatDateID,
  formatIDR,
  getSubscriptionUrgency,
  monthlyEquivalentIDR,
} from '../utils/format';

export type NavTab = 'overview' | 'subscriptions' | 'wishlist' | 'payments';

interface OverviewSectionProps {
  data: KovaDashboardPayload;
  onNavigate: (tab: NavTab) => void;
  onMarkSubscriptionPaid: (sub: Subscription) => Promise<void>;
  onOpenAllocate: (item: WishlistItem) => void;
  onOpenAddSubscription: () => void;
  onOpenAddWishlist: () => void;
  onOpenAddPayment: () => void;
}

export const OverviewSection: React.FC<OverviewSectionProps> = ({
  data,
  onNavigate,
  onMarkSubscriptionPaid,
  onOpenAllocate,
  onOpenAddSubscription,
  onOpenAddWishlist,
  onOpenAddPayment,
}) => {
  const [payingId, setPayingId] = useState<number | null>(null);
  const [reminderFeedback, setReminderFeedback] = useState<string | null>(null);

  const activeSubs = data.subscriptions.filter((s) => s.status === 'active');
  const monthlyRunRate = activeSubs.reduce(
    (sum, s) => sum + monthlyEquivalentIDR(s.cost_idr, s.billing_cycle),
    0
  );

  const urgentSubs = activeSubs
    .map((sub) => ({sub, meta: getSubscriptionUrgency(sub)}))
    .filter(({meta}) => meta.urgency === 'overdue' || meta.urgency === 'due_soon')
    .sort((a, b) => a.meta.days - b.meta.days);

  const urgentTotalIdr = urgentSubs.reduce((sum, x) => sum + x.sub.cost_idr, 0);

  const activeWishlist = data.wishlist.filter((w) => w.status !== 'purchased');
  const totalAllocatedIdr = activeWishlist.reduce((sum, w) => sum + w.allocated_budget_idr, 0);
  const totalWishlistTargetIdr = activeWishlist.reduce((sum, w) => sum + w.target_price_idr, 0);
  const budgetCapIdr = data.settings.monthly_wishlist_budget_idr;
  const budgetUtilizationPct =
    budgetCapIdr > 0 ? Math.min(100, Math.round((totalAllocatedIdr / budgetCapIdr) * 100)) : 0;

  const paidRecords = data.payments.filter((p) => p.status === 'paid');
  const pendingRecords = data.payments.filter((p) => p.status === 'pending');
  const totalPaidIdr = paidRecords.reduce((sum, p) => sum + p.amount_idr, 0);
  const totalPendingIdr = pendingRecords.reduce((sum, p) => sum + p.amount_idr, 0);

  const handleMarkPaid = async (sub: Subscription) => {
    setPayingId(sub.id);
    try {
      await onMarkSubscriptionPaid(sub);
    } finally {
      setPayingId(null);
    }
  };

  const handleTriggerBrowserReminder = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setReminderFeedback('Browser notifications are unavailable here; reminders stay visible in your queue.');
      return;
    }

    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }

    if (permission !== 'granted') {
      setReminderFeedback('Notification permission was not granted. Active reminders remain pinned below.');
      return;
    }

    const summary =
      urgentSubs.length > 0
        ? `${urgentSubs.length} subscription(s) due soon totaling ${formatIDR(urgentTotalIdr)}. Next: ${urgentSubs[0].sub.name}.`
        : 'All active subscriptions are currently ahead of their reminder windows.';

    new Notification('Kova Payment Reminder', {
      body: summary,
      icon: '/pwa-192x192.png',
    });
    setReminderFeedback('Reminder notification dispatched.');
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section aria-label="Financial summary" className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span className="truncate">Monthly Recurring</span>
            <CalendarClock className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className="mt-2 sm:mt-2.5 text-base sm:text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums truncate">
            {formatIDR(monthlyRunRate)}
          </p>
          <p className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            {activeSubs.length} active · {formatIDR(monthlyRunRate * 12)}/yr
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span className="truncate">Due Reminders</span>
            <Bell className={`w-4 h-4 shrink-0 ${urgentSubs.length > 0 ? 'text-amber-600' : 'text-slate-400'}`} />
          </div>
          <p className="mt-2 sm:mt-2.5 text-base sm:text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums truncate">
            {urgentSubs.length} {urgentSubs.length === 1 ? 'bill' : 'bills'}
          </p>
          <p className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            {urgentSubs.length > 0 ? (
              <span className="text-amber-700 font-medium">{formatIDR(urgentTotalIdr)} due</span>
            ) : (
              'All schedules on track'
            )}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span className="truncate">Wishlist Allocated</span>
            <Wallet className="w-4 h-4 text-teal-700 shrink-0" />
          </div>
          <p className="mt-2 sm:mt-2.5 text-base sm:text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums truncate">
            {formatIDR(totalAllocatedIdr)}
          </p>
          <p className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            {budgetUtilizationPct}% of {formatIDR(budgetCapIdr)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span className="truncate">Recorded Payments</span>
            <CheckCircle2 className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className="mt-2 sm:mt-2.5 text-base sm:text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums truncate">
            {formatIDR(totalPaidIdr)}
          </p>
          <p className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            {paidRecords.length} settled ·{' '}
            {data.purchases.filter((p) => p.status === 'paying').length > 0
              ? `${data.purchases.filter((p) => p.status === 'paying').length} paying`
              : pendingRecords.length > 0
              ? `${formatIDR(totalPendingIdr)} pending`
              : 'All paid'}
          </p>
        </div>
      </section>

      {/* Main Split: Reminders + Wishlist Allocation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Reminders & Upcoming */}
        <section className="lg:col-span-7 flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Payment Reminders</h2>
              <p className="text-xs text-slate-500">
                Subscriptions inside their reminder window and pending bills
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTriggerBrowserReminder}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Test Alert
              </button>
              <button
                type="button"
                onClick={() => onNavigate('subscriptions')}
                className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50 transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <span>All Plans</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {reminderFeedback && (
            <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-100 text-xs text-slate-600 flex items-center justify-between gap-2">
              <span>{reminderFeedback}</span>
              <button
                type="button"
                onClick={() => setReminderFeedback(null)}
                className="text-slate-500 hover:text-slate-900 font-medium"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="flex-1 divide-y divide-slate-100">
            {urgentSubs.length === 0 && pendingRecords.length === 0 ? (
              <div className="p-8 text-center">
                <CheckCircle2 className="w-8 h-8 text-teal-600 mx-auto" />
                <p className="mt-3 text-sm font-medium text-slate-900">No urgent payments right now</p>
                <p className="mt-1 text-xs text-slate-500">
                  Upcoming renewals will appear here as they enter their reminder window.
                </p>
                <button
                  type="button"
                  onClick={onOpenAddSubscription}
                  className="mt-4 inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Subscription</span>
                </button>
              </div>
            ) : (
              <>
                {urgentSubs.map(({sub, meta}) => (
                  <div
                    key={`sub-${sub.id}`}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-6 py-3.5 sm:py-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {meta.urgency === 'overdue' ? (
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        ) : (
                          <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                        )}
                        <p className="text-sm font-semibold text-slate-900 truncate">{sub.name}</p>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span
                          className={
                            meta.urgency === 'overdue'
                              ? 'text-rose-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {meta.label}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Due {formatDateID(sub.next_due_date)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{sub.payment_method}</span>
                      </p>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span className="text-sm font-semibold text-slate-900 font-mono tabular-nums">
                        {formatIDR(sub.cost_idr)}
                      </span>
                      <button
                        type="button"
                        disabled={payingId === sub.id}
                        onClick={() => handleMarkPaid(sub)}
                        className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl sm:rounded-lg bg-teal-700 text-xs font-medium text-white hover:bg-teal-800 active:scale-[0.98] disabled:opacity-60 transition-all whitespace-nowrap shrink-0"
                      >
                        {payingId === sub.id ? 'Recording...' : 'Mark Paid'}
                      </button>
                    </div>
                  </div>
                ))}

                {pendingRecords.slice(0, 3).map((rec: PaymentRecord) => (
                  <div
                    key={`pay-${rec.id}`}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                        <p className="text-sm font-semibold text-slate-900 truncate">{rec.product_name}</p>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span className="text-amber-700 font-medium">Pending {rec.payment_type}</span>
                        <span aria-hidden="true">·</span>
                        <span>Scheduled {formatDateID(rec.payment_date)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{rec.merchant || rec.payment_method}</span>
                      </p>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <span className="text-sm font-semibold text-slate-900 font-mono tabular-nums">
                        {formatIDR(rec.amount_idr)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('payments')}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                      >
                        Review
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>

        {/* Right: Wishlist Budget Allocation */}
        <section className="lg:col-span-5 flex flex-col rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Wishlist Budgets</h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {formatIDR(totalAllocatedIdr)} allocated of {formatIDR(totalWishlistTargetIdr)} needed
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('wishlist')}
              className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50 transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <span>Manage</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/50">
            <div className="flex items-center justify-between text-xs text-slate-600 mb-2">
              <span>Budget Pool Allocation</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {formatIDR(Math.max(0, budgetCapIdr - totalAllocatedIdr))} unallocated
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full rounded-full bg-teal-600 transition-all"
                style={{width: `${budgetUtilizationPct}%`}}
              />
            </div>
          </div>

          <div className="flex-1 divide-y divide-slate-100">
            {activeWishlist.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-900">Your wishlist is empty</p>
                <p className="mt-1 text-xs text-slate-500">
                  Add products you plan to buy and allocate IDR budget toward them.
                </p>
                <button
                  type="button"
                  onClick={onOpenAddWishlist}
                  className="mt-4 inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Wishlist Item</span>
                </button>
              </div>
            ) : (
              activeWishlist.slice(0, 4).map((item) => {
                const pct = Math.min(100, Math.round((item.allocated_budget_idr / item.target_price_idr) * 100));
                return (
                  <div key={item.id} className="px-6 py-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{item.name}</p>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          {item.category} ·{' '}
                          <span className={item.status === 'ready' ? 'text-teal-700 font-medium' : ''}>
                            {item.status === 'ready' ? 'Ready to buy' : `${pct}% funded`}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenAllocate(item)}
                        className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        Allocate
                      </button>
                    </div>
                    <div className="mt-2.5 flex items-center gap-3">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.status === 'ready' ? 'bg-teal-600' : 'bg-slate-800'
                          }`}
                          style={{width: `${pct}%`}}
                        />
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
                        {formatIDR(item.allocated_budget_idr)} / {formatIDR(item.target_price_idr)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Recent Payment Records */}
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Recent Product Payment Records</h2>
            <p className="text-xs text-slate-500">Latest IDR transactions across products and renewals</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAddPayment}
              className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              Record Payment
            </button>
            <button
              type="button"
              onClick={() => onNavigate('payments')}
              className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50 transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <span>Full Ledger</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {data.payments.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-900">No payment records yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Record product purchases, deposits, or installments to keep your IDR ledger complete.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Tap List */}
            <div className="md:hidden divide-y divide-slate-100">
              {data.payments.slice(0, 5).map((rec) => (
                <div key={rec.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">{rec.product_name}</p>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      <span className="capitalize">{rec.payment_type}</span> · {rec.payment_method} ·{' '}
                      <span className="font-mono tabular-nums">{formatDateID(rec.payment_date)}</span>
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
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-medium text-slate-500 bg-slate-50/50">
                    <th className="py-3 px-6">Product</th>
                    <th className="py-3 px-4">Type &amp; Method</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-6 text-right">Amount (IDR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {data.payments.slice(0, 5).map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3.5 px-6">
                        <p className="font-medium text-slate-900">{rec.product_name}</p>
                        <p className="text-xs text-slate-500">
                          {rec.merchant || rec.category}
                          {rec.reference_code ? ` · ${rec.reference_code}` : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        <span className="capitalize">{rec.payment_type}</span> · {rec.payment_method}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDateID(rec.payment_date)}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium">
                        <span className={rec.status === 'paid' ? 'text-teal-700' : 'text-amber-700'}>
                          {rec.status === 'paid' ? 'Paid' : 'Pending'}
                        </span>
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatIDR(rec.amount_idr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
};

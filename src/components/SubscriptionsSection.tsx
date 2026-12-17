import React, {useMemo, useState} from 'react';
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  Clock,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  BillingCycle,
  Subscription,
  SubscriptionReminder,
  SubscriptionStatus,
} from '../types/kova';
import {
  formatDateID,
  formatIDR,
  getSubscriptionUrgency,
  monthlyEquivalentIDR,
  todayISO,
} from '../utils/format';
import {ModalSheet} from './ModalSheet';

interface SubscriptionsSectionProps {
  subscriptions: Subscription[];
  reminders: SubscriptionReminder[];
  backgroundRemindersEnabled: boolean;
  onToggleBackgroundReminders: (enabled: boolean) => Promise<void>;
  onRunBackgroundCheck: () => Promise<void>;
  onDismissReminder: (reminderId: number) => Promise<void>;
  onCreate: (payload: Omit<Subscription, 'id' | 'created_at'>) => Promise<void>;
  onUpdate: (id: number, payload: Partial<Subscription>) => Promise<void>;
  onMarkPaid: (sub: Subscription) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  externalAddOpen: boolean;
  setExternalAddOpen: (open: boolean) => void;
}

type FilterMode = 'all' | 'due_soon' | 'active' | 'paused';

const DEFAULT_FORM = {
  name: '',
  provider: '',
  category: 'Streaming',
  cost_idr: '',
  billing_cycle: 'monthly' as BillingCycle,
  next_due_date: todayISO(),
  reminder_days_before: '3',
  status: 'active' as SubscriptionStatus,
  auto_pay: false,
  payment_method: 'GoPay',
  notes: '',
};

export const SubscriptionsSection: React.FC<SubscriptionsSectionProps> = ({
  subscriptions,
  reminders,
  backgroundRemindersEnabled,
  onToggleBackgroundReminders,
  onRunBackgroundCheck,
  onDismissReminder,
  onCreate,
  onUpdate,
  onMarkPaid,
  onDelete,
  externalAddOpen,
  setExternalAddOpen,
}) => {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');
  const [checkingNow, setCheckingNow] = useState(false);
  const [reminderStatusMsg, setReminderStatusMsg] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [editing, setEditing] = useState<Subscription | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const modalOpen = externalAddOpen || editing !== null;

  const openCreateModal = () => {
    setEditing(null);
    setForm(DEFAULT_FORM);
    setFormError(null);
    setExternalAddOpen(true);
  };

  const openEditModal = (sub: Subscription) => {
    setExternalAddOpen(false);
    setEditing(sub);
    setForm({
      name: sub.name,
      provider: sub.provider,
      category: sub.category,
      cost_idr: String(sub.cost_idr),
      billing_cycle: sub.billing_cycle,
      next_due_date: sub.next_due_date,
      reminder_days_before: String(sub.reminder_days_before),
      status: sub.status,
      auto_pay: sub.auto_pay === 1,
      payment_method: sub.payment_method,
      notes: sub.notes,
    });
    setFormError(null);
  };

  const closeModal = () => {
    setExternalAddOpen(false);
    setEditing(null);
    setFormError(null);
  };

  const activeSubs = subscriptions.filter((s) => s.status === 'active');
  const monthlyTotal = activeSubs.reduce(
    (sum, s) => sum + monthlyEquivalentIDR(s.cost_idr, s.billing_cycle),
    0
  );
  const dueSoonList = activeSubs.filter((s) => {
    const {urgency} = getSubscriptionUrgency(s);
    return urgency === 'overdue' || urgency === 'due_soon';
  });

  const filteredSubs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subscriptions.filter((sub) => {
      if (q) {
        const hay = `${sub.name} ${sub.provider} ${sub.category} ${sub.payment_method}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'active') return sub.status === 'active';
      if (filter === 'paused') return sub.status !== 'active';
      if (filter === 'due_soon') {
        const {urgency} = getSubscriptionUrgency(sub);
        return urgency === 'overdue' || urgency === 'due_soon';
      }
      return true;
    });
  }, [subscriptions, filter, search]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cost = Number(form.cost_idr);
    const reminder = Number(form.reminder_days_before);
    if (!form.name.trim()) {
      setFormError('Subscription name is required.');
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      setFormError('Enter a valid IDR cost.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: form.name.trim(),
        provider: form.provider.trim() || form.name.trim(),
        category: form.category.trim() || 'General',
        cost_idr: Math.round(cost),
        billing_cycle: form.billing_cycle,
        next_due_date: form.next_due_date,
        reminder_days_before: Number.isFinite(reminder) ? Math.max(0, Math.min(60, Math.round(reminder))) : 3,
        status: form.status,
        auto_pay: form.auto_pay ? 1 : 0,
        payment_method: form.payment_method.trim() || 'GoPay',
        notes: form.notes.trim(),
      };
      if (editing) {
        await onUpdate(editing.id, payload);
      } else {
        await onCreate(payload);
      }
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save subscription.');
    } finally {
      setSaving(false);
    }
  };

  const handleMarkPaid = async (sub: Subscription) => {
    setBusyId(sub.id);
    try {
      await onMarkPaid(sub);
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePause = async (sub: Subscription) => {
    setBusyId(sub.id);
    try {
      const nextStatus: SubscriptionStatus = sub.status === 'active' ? 'paused' : 'active';
      await onUpdate(sub.id, {status: nextStatus});
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Metric Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">Monthly Equivalent</p>
          <p className="mt-2 text-base sm:text-2xl font-bold text-slate-900 font-mono tabular-nums truncate">
            {formatIDR(monthlyTotal)}
          </p>
          <p className="mt-1 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            {formatIDR(monthlyTotal * 12)}/yr
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">Due Reminders</p>
          <p className="mt-2 text-base sm:text-2xl font-bold text-slate-900 font-mono tabular-nums truncate">
            {dueSoonList.length} {dueSoonList.length === 1 ? 'reminder' : 'reminders'}
          </p>
          <p className="mt-1 text-[11px] sm:text-xs text-slate-500 tabular-nums truncate">
            Due: {formatIDR(dueSoonList.reduce((sum, s) => sum + s.cost_idr, 0))}
          </p>
        </div>

        <div className="col-span-2 sm:col-span-1 rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500">Subscriptions Tracked</p>
          <p className="mt-2 text-lg sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {activeSubs.length} active
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {subscriptions.length - activeSubs.length} paused or cancelled
          </p>
        </div>
      </div>

      {/* Background Reminder Runner Panel */}
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <BellRing className="w-5 h-5 text-teal-700 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Background Subscription Reminders
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Server scheduler and PWA Service Worker monitor all active subscriptions in the background.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleBackgroundReminders(!backgroundRemindersEnabled)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                backgroundRemindersEnabled
                  ? 'border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {backgroundRemindersEnabled ? 'Background Runner: On' : 'Background Runner: Off'}
            </button>

            {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={async () => {
                  const res = await Notification.requestPermission();
                  setNotifPermission(res);
                  if (res === 'granted') {
                    setReminderStatusMsg('Browser notifications enabled for background reminders.');
                  }
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Enable Notifications
              </button>
            )}

            <button
              type="button"
              disabled={checkingNow}
              onClick={async () => {
                setCheckingNow(true);
                setReminderStatusMsg(null);
                try {
                  await onRunBackgroundCheck();
                  setReminderStatusMsg('Background check completed across all active subscriptions.');
                } finally {
                  setCheckingNow(false);
                }
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingNow ? 'animate-spin' : ''}`} />
              <span>{checkingNow ? 'Scanning...' : 'Run Check Now'}</span>
            </button>
          </div>
        </div>

        {reminderStatusMsg && (
          <div className="px-6 py-2.5 bg-slate-50 border-t border-slate-100 text-xs text-slate-600 flex items-center justify-between">
            <span>{reminderStatusMsg}</span>
            <button
              type="button"
              onClick={() => setReminderStatusMsg(null)}
              className="font-medium text-slate-500 hover:text-slate-900"
            >
              Close
            </button>
          </div>
        )}

        {reminders.length > 0 && (
          <div className="border-t border-slate-100 divide-y divide-slate-100 bg-amber-50/30">
            {reminders.map((rem) => {
              const linkedSub = subscriptions.find((s) => s.id === rem.subscription_id);
              return (
                <div
                  key={rem.id}
                  className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900">{rem.message}</p>
                    <p className="text-slate-500 mt-0.5">
                      {rem.provider} · Scheduled {formatDateID(rem.next_due_date)} ·{' '}
                      <span
                        className={
                          rem.urgency === 'overdue'
                            ? 'text-rose-700 font-medium'
                            : 'text-amber-700 font-medium'
                        }
                      >
                        {rem.urgency === 'overdue' ? 'Overdue' : 'Due soon'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {linkedSub && (
                      <button
                        type="button"
                        onClick={() => handleMarkPaid(linkedSub)}
                        className="min-h-[36px] px-3 py-1 rounded-lg bg-teal-700 text-white font-medium hover:bg-teal-800 whitespace-nowrap shrink-0"
                      >
                        Mark Paid
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDismissReminder(rem.id)}
                      className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Controls Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto no-scrollbar">
          {(
            [
              {id: 'all', label: `All (${subscriptions.length})`},
              {id: 'due_soon', label: `Reminders (${dueSoonList.length})`},
              {id: 'active', label: `Active (${activeSubs.length})`},
              {id: 'paused', label: 'Paused'},
            ] as {id: FilterMode; label: string}[]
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
              placeholder="Search subscriptions..."
              aria-label="Search subscriptions"
              className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="hidden lg:inline-flex min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Subscription</span>
          </button>
        </div>
      </div>

      {/* Subscriptions Ledger */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        {filteredSubs.length === 0 ? (
          <div className="p-10 text-center">
            <BellRing className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="mt-3 text-sm font-medium text-slate-900">No subscriptions match this view</p>
            <p className="mt-1 text-xs text-slate-500">
              Add a recurring plan with your billing date to get IDR payment reminders.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Subscription</span>
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Card List (One-hand thumb targets, no horizontal scroll) */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredSubs.map((sub) => {
                const meta = getSubscriptionUrgency(sub);
                const isBusy = busyId === sub.id;
                return (
                  <div key={sub.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{sub.name}</p>
                        <p className="mt-0.5 text-xs text-slate-500 truncate">
                          {sub.provider} · {sub.payment_method}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-mono tabular-nums font-semibold text-slate-900">
                          {formatIDR(sub.cost_idr)}
                        </p>
                        <p className="text-[11px] text-slate-500 capitalize">{sub.billing_cycle}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono tabular-nums text-slate-600">
                        Due {formatDateID(sub.next_due_date)}
                      </span>
                      <span className="font-medium inline-flex items-center gap-1">
                        {meta.urgency === 'overdue' && (
                          <>
                            <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                            <span className="text-rose-700">{meta.label}</span>
                          </>
                        )}
                        {meta.urgency === 'due_soon' && (
                          <>
                            <Clock className="w-3.5 h-3.5 text-amber-600" />
                            <span className="text-amber-700">{meta.label}</span>
                          </>
                        )}
                        {meta.urgency === 'upcoming' && (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                            <span className="text-slate-600">{meta.label}</span>
                          </>
                        )}
                        {meta.urgency === 'paused' && (
                          <span className="text-slate-500">{meta.label}</span>
                        )}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {sub.status === 'active' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleMarkPaid(sub)}
                          className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 text-xs font-medium text-white hover:bg-teal-800 active:scale-[0.98] disabled:opacity-60 transition-all"
                        >
                          {isBusy ? 'Saving...' : 'Mark Paid'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleTogglePause(sub)}
                        aria-label={sub.status === 'active' ? 'Pause subscription' : 'Resume subscription'}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 active:bg-slate-100"
                      >
                        {sub.status === 'active' ? (
                          <PauseCircle className="w-4 h-4" />
                        ) : (
                          <PlayCircle className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(sub)}
                        aria-label={`Edit ${sub.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 active:bg-slate-100"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(sub.id)}
                        aria-label={`Delete ${sub.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-rose-600 active:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-medium text-slate-500">
                  <th className="py-3.5 px-6">Service</th>
                  <th className="py-3.5 px-4">Cadence &amp; Reminder</th>
                  <th className="py-3.5 px-4">Next Due</th>
                  <th className="py-3.5 px-4 text-right">Cost (IDR)</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredSubs.map((sub) => {
                  const meta = getSubscriptionUrgency(sub);
                  const isBusy = busyId === sub.id;
                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-4 px-6">
                        <p className="font-semibold text-slate-900">{sub.name}</p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {sub.provider} · {sub.category} · {sub.payment_method}
                          {sub.auto_pay === 1 ? ' · Auto-pay' : ''}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-xs text-slate-600">
                        <span className="capitalize font-medium text-slate-800">{sub.billing_cycle}</span>
                        <span aria-hidden="true"> · </span>
                        <span>Remind {sub.reminder_days_before}d prior</span>
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        <p className="text-xs font-mono tabular-nums text-slate-900">
                          {formatDateID(sub.next_due_date)}
                        </p>
                        <p className="mt-0.5 text-xs font-medium inline-flex items-center gap-1">
                          {meta.urgency === 'overdue' && (
                            <>
                              <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                              <span className="text-rose-700">{meta.label}</span>
                            </>
                          )}
                          {meta.urgency === 'due_soon' && (
                            <>
                              <Clock className="w-3.5 h-3.5 text-amber-600" />
                              <span className="text-amber-700">{meta.label}</span>
                            </>
                          )}
                          {meta.urgency === 'upcoming' && (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                              <span className="text-slate-600">{meta.label}</span>
                            </>
                          )}
                          {meta.urgency === 'paused' && (
                            <span className="text-slate-500">{meta.label}</span>
                          )}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-right whitespace-nowrap">
                        <p className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatIDR(sub.cost_idr)}
                        </p>
                        {sub.billing_cycle !== 'monthly' && (
                          <p className="text-xs font-mono tabular-nums text-slate-500">
                            ~{formatIDR(monthlyEquivalentIDR(sub.cost_idr, sub.billing_cycle))}/mo
                          </p>
                        )}
                      </td>
                      <td className="py-4 px-6">
                        <div className="flex items-center justify-end gap-1.5">
                          {sub.status === 'active' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleMarkPaid(sub)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-teal-700 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                            >
                              {isBusy ? 'Saving...' : 'Mark Paid'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleTogglePause(sub)}
                            title={sub.status === 'active' ? 'Pause subscription' : 'Resume subscription'}
                            aria-label={sub.status === 'active' ? 'Pause subscription' : 'Resume subscription'}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                          >
                            {sub.status === 'active' ? (
                              <PauseCircle className="w-4 h-4" />
                            ) : (
                              <PlayCircle className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(sub)}
                            aria-label={`Edit ${sub.name}`}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(sub.id)}
                            aria-label={`Delete ${sub.name}`}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Modal */}
      <ModalSheet
        open={modalOpen}
        onClose={closeModal}
        title={editing ? 'Edit Subscription' : 'New Subscription'}
        subtitle="Track recurring IDR bills and set payment reminder windows."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Subscription Name
            </label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({...f, name: e.target.value}))}
              placeholder="e.g. Netflix Premium 4K"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Provider</label>
              <input
                type="text"
                value={form.provider}
                onChange={(e) => setForm((f) => ({...f, provider: e.target.value}))}
                placeholder="e.g. Netflix"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Category</label>
              <input
                type="text"
                value={form.category}
                onChange={(e) => setForm((f) => ({...f, category: e.target.value}))}
                placeholder="Streaming, Software, Internet..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Cost (IDR)
              </label>
              <input
                type="number"
                required
                min={0}
                step={1000}
                value={form.cost_idr}
                onChange={(e) => setForm((f) => ({...f, cost_idr: e.target.value}))}
                placeholder="186000"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Billing Cycle
              </label>
              <select
                value={form.billing_cycle}
                onChange={(e) =>
                  setForm((f) => ({...f, billing_cycle: e.target.value as BillingCycle}))
                }
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Next Due Date
              </label>
              <input
                type="date"
                required
                value={form.next_due_date}
                onChange={(e) => setForm((f) => ({...f, next_due_date: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Remind Days Before
              </label>
              <input
                type="number"
                min={0}
                max={60}
                value={form.reminder_days_before}
                onChange={(e) => setForm((f) => ({...f, reminder_days_before: e.target.value}))}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Payment Method
              </label>
              <input
                type="text"
                value={form.payment_method}
                onChange={(e) => setForm((f) => ({...f, payment_method: e.target.value}))}
                placeholder="GoPay, BCA VA, OVO..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none min-h-[44px]">
                <input
                  type="checkbox"
                  checked={form.auto_pay}
                  onChange={(e) => setForm((f) => ({...f, auto_pay: e.target.checked}))}
                  className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span className="text-sm text-slate-700">Auto-pay enabled</span>
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes</label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm((f) => ({...f, notes: e.target.value}))}
              placeholder="Optional plan details"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={closeModal}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Subscription'}
            </button>
          </div>
        </form>
      </ModalSheet>
    </div>
  );
};

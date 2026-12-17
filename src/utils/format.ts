import type {BillingCycle, Subscription} from '../types/kova';

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

export function formatIDR(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return idrFormatter.format(safe).replace(/\u00a0/g, ' ');
}

export function formatDateID(dateStr: string | null | undefined): string {
  if (!dateStr) return 'No target date';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysUntil(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return 999;
  const target = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function monthlyEquivalentIDR(cost: number, cycle: BillingCycle): number {
  if (cycle === 'weekly') return Math.round((cost * 52) / 12);
  if (cycle === 'yearly') return Math.round(cost / 12);
  return cost;
}

export type ReminderUrgency = 'overdue' | 'due_soon' | 'upcoming' | 'paused';

export function getSubscriptionUrgency(sub: Subscription): {
  urgency: ReminderUrgency;
  days: number;
  label: string;
} {
  if (sub.status !== 'active') {
    return {
      urgency: 'paused',
      days: daysUntil(sub.next_due_date),
      label: sub.status === 'paused' ? 'Paused' : 'Cancelled',
    };
  }
  const days = daysUntil(sub.next_due_date);
  if (days < 0) {
    return {
      urgency: 'overdue',
      days,
      label: `Overdue ${Math.abs(days)}d`,
    };
  }
  if (days === 0) {
    return {
      urgency: 'due_soon',
      days,
      label: 'Due today',
    };
  }
  if (days <= sub.reminder_days_before) {
    return {
      urgency: 'due_soon',
      days,
      label: `Due in ${days}d`,
    };
  }
  return {
    urgency: 'upcoming',
    days,
    label: `In ${days}d`,
  };
}

export function safeExternalHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

import type {Subscription} from '../types/kova';

export async function syncSchedulesToServiceWorker(
  subscriptions: Subscription[],
  enabled: boolean
): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    const payload = {
      type: 'SYNC_SUBSCRIPTION_SCHEDULES',
      enabled,
      items: subscriptions.map((s) => ({
        id: s.id,
        name: s.name,
        cost_idr: s.cost_idr,
        next_due_date: s.next_due_date,
        reminder_days_before: s.reminder_days_before,
        status: s.status,
      })),
    };
    if (registration.active) {
      registration.active.postMessage(payload);
    } else if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(payload);
    }

    // Attempt Periodic Background Sync registration when supported (Chromium PWAs)
    const regWithPeriodic = registration as ServiceWorkerRegistration & {
      periodicSync?: {
        register: (tag: string, options: {minInterval: number}) => Promise<void>;
      };
    };
    if (enabled && regWithPeriodic.periodicSync) {
      try {
        await regWithPeriodic.periodicSync.register('kova-subscription-reminders', {
          minInterval: 12 * 60 * 60 * 1000, // 12 hours
        });
      } catch {
        // Periodic sync permission may require installed PWA; client & server timers still run
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function triggerServiceWorkerReminderCheck(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    if (registration.active) {
      registration.active.postMessage({type: 'CHECK_REMINDERS_NOW'});
      return true;
    }
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({type: 'CHECK_REMINDERS_NOW'});
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function clearServiceWorkerReminders(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    if (registration.active) {
      registration.active.postMessage({type: 'CLEAR_REMINDERS'});
    }
  } catch {
    // ignore
  }
}

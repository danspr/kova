import {CacheableResponsePlugin} from 'workbox-cacheable-response';
import {ExpirationPlugin} from 'workbox-expiration';
import {precacheAndRoute} from 'workbox-precaching';
import {registerRoute} from 'workbox-routing';
import {CacheFirst} from 'workbox-strategies';

declare const self: {
  __WB_MANIFEST: Array<{url: string; revision: string | null}>;
  addEventListener: (type: string, listener: (event: any) => void) => void;
  skipWaiting: () => void;
  clients: {
    claim: () => Promise<void>;
    matchAll: (options?: {type?: string; includeUncontrolled?: boolean}) => Promise<any[]>;
    openWindow: (url: string) => Promise<any>;
  };
  registration: {
    showNotification: (title: string, options?: NotificationOptions) => Promise<void>;
  };
};

precacheAndRoute(self.__WB_MANIFEST || []);

registerRoute(
  ({url}) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365}),
      new CacheableResponsePlugin({statuses: [0, 200]}),
    ],
  })
);

registerRoute(
  ({url}) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365}),
      new CacheableResponsePlugin({statuses: [0, 200]}),
    ],
  })
);

interface ScheduleItem {
  id: number;
  name: string;
  cost_idr: number;
  next_due_date: string;
  reminder_days_before: number;
  status: string;
}

const SCHEDULE_CACHE = 'kova-bg-reminders-v1';
const SCHEDULE_URL = '/__kova_sw_schedule.json';
const NOTIFIED_URL = '/__kova_sw_notified.json';

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function formatIDRSimple(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  })
    .format(amount)
    .replace(/\u00a0/g, ' ');
}

async function readSchedule(): Promise<{enabled: boolean; items: ScheduleItem[]}> {
  const cache = await caches.open(SCHEDULE_CACHE);
  const res = await cache.match(SCHEDULE_URL);
  if (!res) return {enabled: false, items: []};
  try {
    return (await res.json()) as {enabled: boolean; items: ScheduleItem[]};
  } catch {
    return {enabled: false, items: []};
  }
}

async function writeSchedule(data: {enabled: boolean; items: ScheduleItem[]}): Promise<void> {
  const cache = await caches.open(SCHEDULE_CACHE);
  await cache.put(
    SCHEDULE_URL,
    new Response(JSON.stringify(data), {
      headers: {'Content-Type': 'application/json'},
    })
  );
}

async function readNotifiedMap(): Promise<Record<string, string>> {
  const cache = await caches.open(SCHEDULE_CACHE);
  const res = await cache.match(NOTIFIED_URL);
  if (!res) return {};
  try {
    return (await res.json()) as Record<string, string>;
  } catch {
    return {};
  }
}

async function writeNotifiedMap(map: Record<string, string>): Promise<void> {
  const cache = await caches.open(SCHEDULE_CACHE);
  await cache.put(
    NOTIFIED_URL,
    new Response(JSON.stringify(map), {
      headers: {'Content-Type': 'application/json'},
    })
  );
}

async function evaluateAndNotify(forceAll = false): Promise<number> {
  const {enabled, items} = await readSchedule();
  if (!enabled || items.length === 0) return 0;

  const todayStr = todayKey();
  const now = new Date();
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const notifiedMap = await readNotifiedMap();

  const dueItems: Array<{item: ScheduleItem; diffDays: number}> = [];

  for (const item of items) {
    if (item.status !== 'active') continue;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.next_due_date);
    if (!match) continue;
    const dueDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const diffDays = Math.round((dueDate.getTime() - todayMid.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays <= item.reminder_days_before) {
      if (forceAll || notifiedMap[String(item.id)] !== todayStr) {
        dueItems.push({item, diffDays});
      }
    }
  }

  if (dueItems.length === 0) return 0;

  for (const {item, diffDays} of dueItems) {
    const timing =
      diffDays < 0
        ? `Overdue by ${Math.abs(diffDays)} day(s)`
        : diffDays === 0
        ? 'Due today'
        : `Due in ${diffDays} day(s)`;

    await self.registration.showNotification(`Kova Reminder: ${item.name}`, {
      body: `${formatIDRSimple(item.cost_idr)} · ${timing}`,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `kova-sub-${item.id}-${todayStr}`,
      data: {url: '/'},
    });

    notifiedMap[String(item.id)] = todayStr;
  }

  await writeNotifiedMap(notifiedMap);
  return dueItems.length;
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event: any) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event: any) => {
  const payload = event.data;
  if (!payload || typeof payload !== 'object') return;

  if (payload.type === 'SYNC_SUBSCRIPTION_SCHEDULES') {
    event.waitUntil(
      (async () => {
        await writeSchedule({
          enabled: Boolean(payload.enabled),
          items: Array.isArray(payload.items) ? payload.items : [],
        });
        await evaluateAndNotify(false);
      })()
    );
  } else if (payload.type === 'CHECK_REMINDERS_NOW') {
    event.waitUntil(evaluateAndNotify(true));
  } else if (payload.type === 'CLEAR_REMINDERS') {
    event.waitUntil(
      (async () => {
        await writeSchedule({enabled: false, items: []});
        await writeNotifiedMap({});
      })()
    );
  }
});

self.addEventListener('periodicsync', (event: any) => {
  if (event.tag === 'kova-subscription-reminders') {
    event.waitUntil(evaluateAndNotify(false));
  }
});

self.addEventListener('notificationclick', (event: any) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow('/');
    })()
  );
});

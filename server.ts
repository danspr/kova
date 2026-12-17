import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {createServer as createViteServer} from 'vite';
import {db, recalculatePurchaseStatus, seedInitialData} from './server/db.ts';

seedInitialData();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({limit: '1mb'}));

function isValidDateString(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function toSafePositiveInt(val: unknown, allowZero = false): number | null {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  if (allowZero ? rounded < 0 : rounded <= 0) return null;
  if (rounded > 1_000_000_000_000) return null;
  return rounded;
}

function sanitizeSafeUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function sanitizeText(val: unknown, maxLen = 200): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function advanceDateByCycle(dateStr: string, cycle: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (cycle === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else if (cycle === 'yearly') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  } else {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  }
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function todayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({status: 'ok'});
});

// Aggregate dashboard fetch
app.get('/api/dashboard', (_req, res) => {
  const subscriptions = db
    .prepare('SELECT * FROM subscriptions ORDER BY next_due_date ASC, id DESC')
    .all();
  const wishlist = db
    .prepare('SELECT * FROM wishlist_items ORDER BY CASE status WHEN \'ready\' THEN 0 WHEN \'saving\' THEN 1 ELSE 2 END, id DESC')
    .all();
  const allocations = db
    .prepare('SELECT * FROM wishlist_allocations ORDER BY allocated_at DESC, id DESC LIMIT 100')
    .all();
  const fundingAccounts = db
    .prepare('SELECT * FROM funding_accounts ORDER BY name ASC, id ASC')
    .all();
  const purchases = db
    .prepare("SELECT * FROM product_purchases ORDER BY CASE status WHEN 'paying' THEN 0 ELSE 1 END, purchase_date DESC, id DESC")
    .all();
  const payments = db
    .prepare('SELECT * FROM payment_records ORDER BY payment_date DESC, id DESC')
    .all();
  const budgetRow = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('monthly_wishlist_budget_idr') as {value: string} | undefined;

  res.json({
    subscriptions,
    wishlist,
    allocations,
    fundingAccounts,
    purchases,
    payments,
    settings: {
      monthly_wishlist_budget_idr: budgetRow ? Number(budgetRow.value) || 25000000 : 25000000,
    },
  });
});

// Settings
app.put('/api/settings', (req, res) => {
  const budget = toSafePositiveInt(req.body?.monthly_wishlist_budget_idr, false);
  if (budget === null) {
    res.status(400).json({error: 'Invalid monthly_wishlist_budget_idr'});
    return;
  }
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    'monthly_wishlist_budget_idr',
    String(budget)
  );
  res.json({monthly_wishlist_budget_idr: budget});
});

// Subscriptions CRUD
app.post('/api/subscriptions', (req, res) => {
  const name = sanitizeText(req.body?.name, 120);
  const provider = sanitizeText(req.body?.provider, 80) || name;
  const category = sanitizeText(req.body?.category, 60) || 'General';
  const costIdr = toSafePositiveInt(req.body?.cost_idr, true);
  const billingCycle = req.body?.billing_cycle;
  const nextDueDate = req.body?.next_due_date;
  const reminderDays = toSafePositiveInt(req.body?.reminder_days_before ?? 3, true);
  const status = req.body?.status ?? 'active';
  const autoPay = req.body?.auto_pay ? 1 : 0;
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'GoPay';
  const notes = sanitizeText(req.body?.notes, 300);

  if (!name || costIdr === null || !isValidDateString(nextDueDate)) {
    res.status(400).json({error: 'Name, cost_idr, and valid next_due_date are required.'});
    return;
  }
  if (!['monthly', 'yearly', 'weekly'].includes(billingCycle)) {
    res.status(400).json({error: 'Invalid billing_cycle.'});
    return;
  }
  if (!['active', 'paused', 'cancelled'].includes(status)) {
    res.status(400).json({error: 'Invalid status.'});
    return;
  }

  const safeReminder = Math.min(60, reminderDays ?? 3);
  const info = db
    .prepare(
      `INSERT INTO subscriptions
        (name, provider, category, cost_idr, billing_cycle, next_due_date, reminder_days_before, status, auto_pay, payment_method, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(name, provider, category, costIdr, billingCycle, nextDueDate, safeReminder, status, autoPay, paymentMethod, notes);

  const created = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(created);
});

app.put('/api/subscriptions/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid subscription id.'});
    return;
  }
  const existing = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({error: 'Subscription not found.'});
    return;
  }

  const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 120) : String(existing.name);
  const provider = req.body?.provider !== undefined ? sanitizeText(req.body.provider, 80) : String(existing.provider);
  const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const costIdr = req.body?.cost_idr !== undefined ? toSafePositiveInt(req.body.cost_idr, true) : Number(existing.cost_idr);
  const billingCycle = req.body?.billing_cycle ?? existing.billing_cycle;
  const nextDueDate = req.body?.next_due_date ?? existing.next_due_date;
  const reminderDays =
    req.body?.reminder_days_before !== undefined
      ? toSafePositiveInt(req.body.reminder_days_before, true)
      : Number(existing.reminder_days_before);
  const status = req.body?.status ?? existing.status;
  const autoPay = req.body?.auto_pay !== undefined ? (req.body.auto_pay ? 1 : 0) : Number(existing.auto_pay);
  const paymentMethod =
    req.body?.payment_method !== undefined ? sanitizeText(req.body.payment_method, 60) : String(existing.payment_method);
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  if (
    !name ||
    costIdr === null ||
    !isValidDateString(nextDueDate) ||
    !['monthly', 'yearly', 'weekly'].includes(String(billingCycle)) ||
    !['active', 'paused', 'cancelled'].includes(String(status))
  ) {
    res.status(400).json({error: 'Invalid subscription update payload.'});
    return;
  }

  const safeReminder = Math.min(60, reminderDays ?? 3);
  db.prepare(
    `UPDATE subscriptions
     SET name = ?, provider = ?, category = ?, cost_idr = ?, billing_cycle = ?,
         next_due_date = ?, reminder_days_before = ?, status = ?, auto_pay = ?,
         payment_method = ?, notes = ?
     WHERE id = ?`
  ).run(name, provider, category, costIdr, billingCycle, nextDueDate, safeReminder, status, autoPay, paymentMethod, notes, id);

  const updated = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
  res.json(updated);
});

app.post('/api/subscriptions/:id/mark-paid', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid subscription id.'});
    return;
  }
  const sub = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as
    | {
        id: number;
        name: string;
        provider: string;
        cost_idr: number;
        billing_cycle: string;
        next_due_date: string;
        payment_method: string;
      }
    | undefined;
  if (!sub) {
    res.status(404).json({error: 'Subscription not found.'});
    return;
  }

  const paymentDate = isValidDateString(req.body?.payment_date) ? req.body.payment_date : todayDateString();
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || sub.payment_method;
  const referenceCode = sanitizeText(req.body?.reference_code, 60) || `SUB-${sub.id}-${Date.now().toString().slice(-5)}`;
  const nextDue = advanceDateByCycle(sub.next_due_date, sub.billing_cycle);

  const tx = db.transaction(() => {
    const payInfo = db
      .prepare(
        `INSERT INTO payment_records
          (product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, subscription_id, notes)
         VALUES (?, 'Subscription', ?, ?, ?, ?, ?, 'subscription', 'paid', ?, ?)`
      )
      .run(
        sub.name,
        Math.max(1, sub.cost_idr),
        paymentDate,
        paymentMethod,
        sub.provider,
        referenceCode,
        sub.id,
        `Subscription renewal (${sub.billing_cycle})`
      );

    db.prepare('UPDATE subscriptions SET next_due_date = ?, status = \'active\' WHERE id = ?').run(nextDue, sub.id);
    return {
      subscription: db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(sub.id),
      payment: db.prepare('SELECT * FROM payment_records WHERE id = ?').get(payInfo.lastInsertRowid),
    };
  });

  res.json(tx());
});

app.delete('/api/subscriptions/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid subscription id.'});
    return;
  }
  const result = db.prepare('DELETE FROM subscriptions WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({error: 'Subscription not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Wishlist CRUD & Budget Allocation
app.post('/api/wishlist', (req, res) => {
  const name = sanitizeText(req.body?.name, 140);
  const category = sanitizeText(req.body?.category, 60) || 'Tech & Gear';
  const targetPrice = toSafePositiveInt(req.body?.target_price_idr, false);
  const allocatedBudget = toSafePositiveInt(req.body?.allocated_budget_idr ?? 0, true);
  const priority = req.body?.priority ?? 'medium';
  const targetDate = isValidDateString(req.body?.target_date) ? req.body.target_date : null;
  const merchant = sanitizeText(req.body?.merchant, 100);
  const productUrl = sanitizeSafeUrl(req.body?.product_url);
  const notes = sanitizeText(req.body?.notes, 300);

  if (!name || targetPrice === null || allocatedBudget === null) {
    res.status(400).json({error: 'Name and valid target_price_idr are required.'});
    return;
  }
  if (!['high', 'medium', 'low'].includes(priority)) {
    res.status(400).json({error: 'Invalid priority.'});
    return;
  }

  const initialStatus = allocatedBudget >= targetPrice ? 'ready' : 'saving';

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO wishlist_items
          (name, category, target_price_idr, allocated_budget_idr, priority, target_date, merchant, product_url, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(name, category, targetPrice, allocatedBudget, priority, targetDate, merchant, productUrl, initialStatus, notes);

    if (allocatedBudget > 0) {
      db.prepare(
        `INSERT INTO wishlist_allocations (wishlist_item_id, amount_idr, note, allocated_at)
         VALUES (?, ?, ?, ?)`
      ).run(info.lastInsertRowid, allocatedBudget, 'Initial budget allocation', todayDateString());
    }
    return db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(info.lastInsertRowid);
  });

  res.status(201).json(tx());
});

app.put('/api/wishlist/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const existing = db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }

  const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 140) : String(existing.name);
  const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const targetPrice =
    req.body?.target_price_idr !== undefined
      ? toSafePositiveInt(req.body.target_price_idr, false)
      : Number(existing.target_price_idr);
  const priority = req.body?.priority ?? existing.priority;
  const targetDate =
    req.body?.target_date === null || req.body?.target_date === ''
      ? null
      : req.body?.target_date !== undefined
      ? isValidDateString(req.body.target_date)
        ? req.body.target_date
        : null
      : (existing.target_date as string | null);
  const merchant = req.body?.merchant !== undefined ? sanitizeText(req.body.merchant, 100) : String(existing.merchant);
  const productUrl =
    req.body?.product_url !== undefined ? sanitizeSafeUrl(req.body.product_url) : String(existing.product_url);
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  if (!name || targetPrice === null || !['high', 'medium', 'low'].includes(String(priority))) {
    res.status(400).json({error: 'Invalid wishlist update payload.'});
    return;
  }

  const currentAllocated = Number(existing.allocated_budget_idr);
  const nextStatus =
    req.body?.status && ['saving', 'ready', 'purchased'].includes(String(req.body.status))
      ? String(req.body.status)
      : existing.status === 'purchased'
      ? 'purchased'
      : currentAllocated >= targetPrice
      ? 'ready'
      : 'saving';

  db.prepare(
    `UPDATE wishlist_items
     SET name = ?, category = ?, target_price_idr = ?, priority = ?, target_date = ?,
         merchant = ?, product_url = ?, status = ?, notes = ?
     WHERE id = ?`
  ).run(name, category, targetPrice, priority, targetDate, merchant, productUrl, nextStatus, notes, id);

  res.json(db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id));
});

app.post('/api/wishlist/:id/allocate', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const amountRaw = Number(req.body?.amount_idr);
  if (!Number.isFinite(amountRaw) || Math.round(amountRaw) === 0 || Math.abs(amountRaw) > 1_000_000_000_000) {
    res.status(400).json({error: 'Invalid allocation amount.'});
    return;
  }
  const amount = Math.round(amountRaw);
  const note = sanitizeText(req.body?.note, 180) || (amount > 0 ? 'Budget allocation' : 'Budget adjustment');

  const item = db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id) as
    | {id: number; target_price_idr: number; allocated_budget_idr: number; status: string}
    | undefined;
  if (!item) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }

  const nextAllocated = Math.max(0, item.allocated_budget_idr + amount);
  const nextStatus =
    item.status === 'purchased' ? 'purchased' : nextAllocated >= item.target_price_idr ? 'ready' : 'saving';

  const tx = db.transaction(() => {
    db.prepare('UPDATE wishlist_items SET allocated_budget_idr = ?, status = ? WHERE id = ?').run(
      nextAllocated,
      nextStatus,
      id
    );
    const allocInfo = db
      .prepare(
        `INSERT INTO wishlist_allocations (wishlist_item_id, amount_idr, note, allocated_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(id, amount, note, todayDateString());

    return {
      item: db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id),
      allocation: db.prepare('SELECT * FROM wishlist_allocations WHERE id = ?').get(allocInfo.lastInsertRowid),
    };
  });

  res.json(tx());
});

app.post('/api/wishlist/:id/purchase', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const item = db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id) as
    | {id: number; name: string; category: string; target_price_idr: number; merchant: string}
    | undefined;
  if (!item) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }

  const amount = toSafePositiveInt(req.body?.amount_idr ?? item.target_price_idr, false) ?? item.target_price_idr;
  const initialPaid = toSafePositiveInt(req.body?.initial_payment_idr ?? amount, true) ?? amount;
  const paymentDate = isValidDateString(req.body?.payment_date) ? req.body.payment_date : todayDateString();
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'BCA Transfer';
  const referenceCode = sanitizeText(req.body?.reference_code, 60);
  const notes = sanitizeText(req.body?.notes, 300) || 'Purchased from wishlist budget';
  const fundingAccountId =
    req.body?.funding_account_id !== undefined && req.body?.funding_account_id !== null
      ? toSafePositiveInt(req.body.funding_account_id, false)
      : null;
  let borrowedFromName = sanitizeText(req.body?.borrowed_from_name, 100);
  if (fundingAccountId && !borrowedFromName) {
    const acct = db.prepare('SELECT name FROM funding_accounts WHERE id = ?').get(fundingAccountId) as
      | {name: string}
      | undefined;
    if (acct) borrowedFromName = acct.name;
  }

  const tx = db.transaction(() => {
    db.prepare("UPDATE wishlist_items SET status = 'purchased' WHERE id = ?").run(id);

    let purchaseId: number | null = null;
    if (borrowedFromName) {
      const purchaseInfo = db
        .prepare(
          `INSERT INTO product_purchases
            (product_name, category, merchant, total_price_idr, funding_account_id, borrowed_from_name, purchase_date, wishlist_item_id, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paying', ?)`
        )
        .run(
          item.name,
          item.category,
          item.merchant,
          amount,
          fundingAccountId,
          borrowedFromName,
          paymentDate,
          item.id,
          notes
        );
      purchaseId = Number(purchaseInfo.lastInsertRowid);
    }

    let payRowId: number | bigint | null = null;
    if (initialPaid > 0) {
      const payInfo = db
        .prepare(
          `INSERT INTO payment_records
            (product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`
        )
        .run(
          item.name,
          item.category,
          initialPaid,
          paymentDate,
          paymentMethod,
          item.merchant,
          referenceCode,
          initialPaid < amount ? 'deposit' : 'full',
          item.id,
          purchaseId,
          notes
        );
      payRowId = payInfo.lastInsertRowid;
    }

    if (purchaseId !== null) {
      recalculatePurchaseStatus(purchaseId);
    }

    return {
      item: db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id),
      purchase: purchaseId ? db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(purchaseId) : null,
      payment: payRowId ? db.prepare('SELECT * FROM payment_records WHERE id = ?').get(payRowId) : null,
    };
  });

  res.json(tx());
});

app.delete('/api/wishlist/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const result = db.prepare('DELETE FROM wishlist_items WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Funding Accounts CRUD
app.post('/api/funding-accounts', (req, res) => {
  const name = sanitizeText(req.body?.name, 100);
  const accountType = req.body?.account_type ?? 'savings';
  const notes = sanitizeText(req.body?.notes, 200);

  if (!name) {
    res.status(400).json({error: 'Account name is required.'});
    return;
  }
  if (!['savings', 'credit_card', 'paylater', 'personal_loan', 'other'].includes(accountType)) {
    res.status(400).json({error: 'Invalid account_type.'});
    return;
  }

  const existing = db.prepare('SELECT * FROM funding_accounts WHERE LOWER(name) = LOWER(?)').get(name);
  if (existing) {
    res.status(409).json({error: 'A funding account with that name already exists.'});
    return;
  }

  const info = db
    .prepare('INSERT INTO funding_accounts (name, account_type, notes) VALUES (?, ?, ?)')
    .run(name, accountType, notes);
  res.status(201).json(db.prepare('SELECT * FROM funding_accounts WHERE id = ?').get(info.lastInsertRowid));
});

app.delete('/api/funding-accounts/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid account id.'});
    return;
  }
  const result = db.prepare('DELETE FROM funding_accounts WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({error: 'Funding account not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Product Purchases (Borrowed Source + Multi-Payment Payoff Tracking)
app.post('/api/purchases', (req, res) => {
  const productName = sanitizeText(req.body?.product_name, 140);
  const category = sanitizeText(req.body?.category, 60) || 'Tech & Gear';
  const merchant = sanitizeText(req.body?.merchant, 100);
  const totalPriceIdr = toSafePositiveInt(req.body?.total_price_idr, false);
  const purchaseDate = isValidDateString(req.body?.purchase_date) ? req.body.purchase_date : todayDateString();
  const dueDate = isValidDateString(req.body?.due_date) ? req.body.due_date : null;
  const wishlistItemId =
    req.body?.wishlist_item_id !== undefined && req.body?.wishlist_item_id !== null && req.body?.wishlist_item_id !== ''
      ? toSafePositiveInt(req.body.wishlist_item_id, false)
      : null;
  const notes = sanitizeText(req.body?.notes, 300);

  let fundingAccountId =
    req.body?.funding_account_id !== undefined && req.body?.funding_account_id !== null && req.body?.funding_account_id !== ''
      ? toSafePositiveInt(req.body.funding_account_id, false)
      : null;
  let borrowedFromName = sanitizeText(req.body?.borrowed_from_name, 100);

  if (fundingAccountId) {
    const acct = db.prepare('SELECT id, name FROM funding_accounts WHERE id = ?').get(fundingAccountId) as
      | {id: number; name: string}
      | undefined;
    if (!acct) {
      res.status(400).json({error: 'Selected funding account does not exist.'});
      return;
    }
    borrowedFromName = acct.name;
  }

  if (!productName || totalPriceIdr === null || !borrowedFromName) {
    res.status(400).json({error: 'Product name, positive total price, and borrowed funding account are required.'});
    return;
  }

  const initialPaymentIdr = toSafePositiveInt(req.body?.initial_payment_idr ?? 0, true) ?? 0;
  const initialMethod = sanitizeText(req.body?.initial_payment_method, 60) || 'BCA Transfer';
  const initialRef = sanitizeText(req.body?.initial_reference_code, 60);

  const tx = db.transaction(() => {
    // Auto-create funding account if user typed a new custom account name without selecting an ID
    if (!fundingAccountId) {
      const existingAcct = db
        .prepare('SELECT id, name FROM funding_accounts WHERE LOWER(name) = LOWER(?)')
        .get(borrowedFromName) as {id: number; name: string} | undefined;
      if (existingAcct) {
        fundingAccountId = existingAcct.id;
        borrowedFromName = existingAcct.name;
      } else {
        const acctInfo = db
          .prepare("INSERT INTO funding_accounts (name, account_type, notes) VALUES (?, 'other', '')")
          .run(borrowedFromName);
        fundingAccountId = Number(acctInfo.lastInsertRowid);
      }
    }

    const info = db
      .prepare(
        `INSERT INTO product_purchases
          (product_name, category, merchant, total_price_idr, funding_account_id, borrowed_from_name, purchase_date, due_date, wishlist_item_id, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paying', ?)`
      )
      .run(
        productName,
        category,
        merchant,
        totalPriceIdr,
        fundingAccountId,
        borrowedFromName,
        purchaseDate,
        dueDate,
        wishlistItemId,
        notes
      );

    const purchaseId = Number(info.lastInsertRowid);

    if (wishlistItemId) {
      db.prepare("UPDATE wishlist_items SET status = 'purchased' WHERE id = ?").run(wishlistItemId);
    }

    if (initialPaymentIdr > 0) {
      db.prepare(
        `INSERT INTO payment_records
          (product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`
      ).run(
        productName,
        category,
        initialPaymentIdr,
        purchaseDate,
        initialMethod,
        merchant,
        initialRef,
        initialPaymentIdr >= totalPriceIdr ? 'full' : 'deposit',
        wishlistItemId,
        purchaseId,
        `Initial payment toward ${borrowedFromName}`
      );
    }

    recalculatePurchaseStatus(purchaseId);
    return db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(purchaseId);
  });

  res.status(201).json(tx());
});

app.put('/api/purchases/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid purchase id.'});
    return;
  }
  const existing = db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({error: 'Product purchase not found.'});
    return;
  }

  const productName =
    req.body?.product_name !== undefined ? sanitizeText(req.body.product_name, 140) : String(existing.product_name);
  const category =
    req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const merchant =
    req.body?.merchant !== undefined ? sanitizeText(req.body.merchant, 100) : String(existing.merchant);
  const totalPriceIdr =
    req.body?.total_price_idr !== undefined
      ? toSafePositiveInt(req.body.total_price_idr, false)
      : Number(existing.total_price_idr);
  const purchaseDate =
    req.body?.purchase_date !== undefined ? req.body.purchase_date : String(existing.purchase_date);
  const dueDate =
    req.body?.due_date === null || req.body?.due_date === ''
      ? null
      : req.body?.due_date !== undefined
      ? isValidDateString(req.body.due_date)
        ? req.body.due_date
        : null
      : (existing.due_date as string | null);
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  let fundingAccountId =
    req.body?.funding_account_id !== undefined
      ? req.body.funding_account_id
        ? toSafePositiveInt(req.body.funding_account_id, false)
        : null
      : (existing.funding_account_id as number | null);
  let borrowedFromName =
    req.body?.borrowed_from_name !== undefined
      ? sanitizeText(req.body.borrowed_from_name, 100)
      : String(existing.borrowed_from_name);

  if (fundingAccountId) {
    const acct = db.prepare('SELECT name FROM funding_accounts WHERE id = ?').get(fundingAccountId) as
      | {name: string}
      | undefined;
    if (acct) borrowedFromName = acct.name;
  }

  if (!productName || totalPriceIdr === null || !borrowedFromName || !isValidDateString(purchaseDate)) {
    res.status(400).json({error: 'Invalid purchase update payload.'});
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE product_purchases
       SET product_name = ?, category = ?, merchant = ?, total_price_idr = ?,
           funding_account_id = ?, borrowed_from_name = ?, purchase_date = ?, due_date = ?, notes = ?
       WHERE id = ?`
    ).run(
      productName,
      category,
      merchant,
      totalPriceIdr,
      fundingAccountId,
      borrowedFromName,
      purchaseDate,
      dueDate,
      notes,
      id
    );
    recalculatePurchaseStatus(id);
    return db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(id);
  });

  res.json(tx());
});

app.post('/api/purchases/:id/payments', (req, res) => {
  const purchaseId = toSafePositiveInt(req.params.id);
  if (purchaseId === null) {
    res.status(400).json({error: 'Invalid purchase id.'});
    return;
  }
  const purchase = db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(purchaseId) as
    | {
        id: number;
        product_name: string;
        category: string;
        merchant: string;
        borrowed_from_name: string;
        wishlist_item_id: number | null;
      }
    | undefined;
  if (!purchase) {
    res.status(404).json({error: 'Product purchase not found.'});
    return;
  }

  const amountIdr = toSafePositiveInt(req.body?.amount_idr, false);
  const paymentDate = isValidDateString(req.body?.payment_date) ? req.body.payment_date : todayDateString();
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'BCA Transfer';
  const referenceCode = sanitizeText(req.body?.reference_code, 60);
  const paymentType = req.body?.payment_type ?? 'installment';
  const status = req.body?.status ?? 'paid';
  const notes =
    sanitizeText(req.body?.notes, 300) || `Repayment to ${purchase.borrowed_from_name}`;

  if (amountIdr === null) {
    res.status(400).json({error: 'Positive payment amount in IDR is required.'});
    return;
  }
  if (!['full', 'installment', 'deposit', 'subscription'].includes(paymentType)) {
    res.status(400).json({error: 'Invalid payment_type.'});
    return;
  }
  if (!['paid', 'pending'].includes(status)) {
    res.status(400).json({error: 'Invalid status.'});
    return;
  }

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO payment_records
          (product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        purchase.product_name,
        purchase.category,
        amountIdr,
        paymentDate,
        paymentMethod,
        purchase.merchant,
        referenceCode,
        paymentType,
        status,
        purchase.wishlist_item_id,
        purchaseId,
        notes
      );

    recalculatePurchaseStatus(purchaseId);

    return {
      purchase: db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(purchaseId),
      payment: db.prepare('SELECT * FROM payment_records WHERE id = ?').get(info.lastInsertRowid),
    };
  });

  res.status(201).json(tx());
});

app.delete('/api/purchases/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid purchase id.'});
    return;
  }
  const result = db.prepare('DELETE FROM product_purchases WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({error: 'Product purchase not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Payment Records CRUD
app.post('/api/payments', (req, res) => {
  const productName = sanitizeText(req.body?.product_name, 140);
  const category = sanitizeText(req.body?.category, 60) || 'Product Purchase';
  const amountIdr = toSafePositiveInt(req.body?.amount_idr, false);
  const paymentDate = req.body?.payment_date;
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'BCA Transfer';
  const merchant = sanitizeText(req.body?.merchant, 100);
  const referenceCode = sanitizeText(req.body?.reference_code, 60);
  const paymentType = req.body?.payment_type ?? 'full';
  const status = req.body?.status ?? 'paid';
  const wishlistItemId =
    req.body?.wishlist_item_id !== undefined && req.body?.wishlist_item_id !== null
      ? toSafePositiveInt(req.body.wishlist_item_id, false)
      : null;
  const productPurchaseId =
    req.body?.product_purchase_id !== undefined && req.body?.product_purchase_id !== null && req.body?.product_purchase_id !== ''
      ? toSafePositiveInt(req.body.product_purchase_id, false)
      : null;
  const notes = sanitizeText(req.body?.notes, 300);

  if (!productName || amountIdr === null || !isValidDateString(paymentDate)) {
    res.status(400).json({error: 'Product name, positive amount_idr, and valid payment_date are required.'});
    return;
  }
  if (!['full', 'installment', 'deposit', 'subscription'].includes(paymentType)) {
    res.status(400).json({error: 'Invalid payment_type.'});
    return;
  }
  if (!['paid', 'pending'].includes(status)) {
    res.status(400).json({error: 'Invalid status.'});
    return;
  }

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO payment_records
          (product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        productName,
        category,
        amountIdr,
        paymentDate,
        paymentMethod,
        merchant,
        referenceCode,
        paymentType,
        status,
        wishlistItemId,
        productPurchaseId,
        notes
      );

    if (productPurchaseId) {
      recalculatePurchaseStatus(productPurchaseId);
    }

    return db.prepare('SELECT * FROM payment_records WHERE id = ?').get(info.lastInsertRowid);
  });

  res.status(201).json(tx());
});

app.put('/api/payments/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid payment id.'});
    return;
  }
  const existing = db.prepare('SELECT * FROM payment_records WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({error: 'Payment record not found.'});
    return;
  }

  const productName =
    req.body?.product_name !== undefined ? sanitizeText(req.body.product_name, 140) : String(existing.product_name);
  const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const amountIdr =
    req.body?.amount_idr !== undefined ? toSafePositiveInt(req.body.amount_idr, false) : Number(existing.amount_idr);
  const paymentDate = req.body?.payment_date ?? existing.payment_date;
  const paymentMethod =
    req.body?.payment_method !== undefined ? sanitizeText(req.body.payment_method, 60) : String(existing.payment_method);
  const merchant = req.body?.merchant !== undefined ? sanitizeText(req.body.merchant, 100) : String(existing.merchant);
  const referenceCode =
    req.body?.reference_code !== undefined ? sanitizeText(req.body.reference_code, 60) : String(existing.reference_code);
  const paymentType = req.body?.payment_type ?? existing.payment_type;
  const status = req.body?.status ?? existing.status;
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  if (
    !productName ||
    amountIdr === null ||
    !isValidDateString(paymentDate) ||
    !['full', 'installment', 'deposit', 'subscription'].includes(String(paymentType)) ||
    !['paid', 'pending'].includes(String(status))
  ) {
    res.status(400).json({error: 'Invalid payment update payload.'});
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE payment_records
       SET product_name = ?, category = ?, amount_idr = ?, payment_date = ?, payment_method = ?,
           merchant = ?, reference_code = ?, payment_type = ?, status = ?, notes = ?
       WHERE id = ?`
    ).run(productName, category, amountIdr, paymentDate, paymentMethod, merchant, referenceCode, paymentType, status, notes, id);

    if (existing.product_purchase_id) {
      recalculatePurchaseStatus(Number(existing.product_purchase_id));
    }
    return db.prepare('SELECT * FROM payment_records WHERE id = ?').get(id);
  });

  res.json(tx());
});

app.delete('/api/payments/:id', (req, res) => {
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid payment id.'});
    return;
  }
  const existing = db
    .prepare('SELECT product_purchase_id FROM payment_records WHERE id = ?')
    .get(id) as {product_purchase_id: number | null} | undefined;
  if (!existing) {
    res.status(404).json({error: 'Payment record not found.'});
    return;
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM payment_records WHERE id = ?').run(id);
    if (existing.product_purchase_id) {
      recalculatePurchaseStatus(existing.product_purchase_id);
    }
  });
  tx();

  res.json({deleted: true, id});
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));

  if (!isProd) {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kova server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Kova server:', err);
  process.exit(1);
});

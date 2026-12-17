import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, {recursive: true});
}

const dbPath = path.join(dataDir, 'kova.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    provider TEXT NOT NULL,
    category TEXT NOT NULL,
    cost_idr INTEGER NOT NULL CHECK (cost_idr >= 0),
    billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly', 'weekly')),
    next_due_date TEXT NOT NULL,
    reminder_days_before INTEGER NOT NULL DEFAULT 3 CHECK (reminder_days_before >= 0 AND reminder_days_before <= 60),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
    auto_pay INTEGER NOT NULL DEFAULT 0 CHECK (auto_pay IN (0, 1)),
    payment_method TEXT NOT NULL DEFAULT 'GoPay',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS subscription_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    reminder_date TEXT NOT NULL,
    urgency TEXT NOT NULL CHECK (urgency IN ('overdue', 'due_soon')),
    message TEXT NOT NULL,
    is_dismissed INTEGER NOT NULL DEFAULT 0 CHECK (is_dismissed IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(subscription_id, reminder_date)
  );

  CREATE TABLE IF NOT EXISTS wishlist_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    target_price_idr INTEGER NOT NULL CHECK (target_price_idr > 0),
    allocated_budget_idr INTEGER NOT NULL DEFAULT 0 CHECK (allocated_budget_idr >= 0),
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
    target_date TEXT,
    merchant TEXT NOT NULL DEFAULT '',
    product_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'saving' CHECK (status IN ('saving', 'ready', 'purchased')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS wishlist_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    wishlist_item_id INTEGER NOT NULL REFERENCES wishlist_items(id) ON DELETE CASCADE,
    amount_idr INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    allocated_at TEXT NOT NULL DEFAULT (date('now'))
  );

  CREATE TABLE IF NOT EXISTS funding_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'savings' CHECK (account_type IN ('savings', 'credit_card', 'paylater', 'personal_loan', 'other')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS product_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    product_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Tech & Gear',
    merchant TEXT NOT NULL DEFAULT '',
    total_price_idr INTEGER NOT NULL CHECK (total_price_idr > 0),
    funding_account_id INTEGER REFERENCES funding_accounts(id) ON DELETE SET NULL,
    borrowed_from_name TEXT NOT NULL,
    purchase_date TEXT NOT NULL,
    due_date TEXT,
    wishlist_item_id INTEGER REFERENCES wishlist_items(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'paying' CHECK (status IN ('paying', 'paid')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payment_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    product_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Product Purchase',
    amount_idr INTEGER NOT NULL CHECK (amount_idr > 0),
    payment_date TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'BCA Transfer',
    merchant TEXT NOT NULL DEFAULT '',
    reference_code TEXT NOT NULL DEFAULT '',
    payment_type TEXT NOT NULL DEFAULT 'full' CHECK (payment_type IN ('full', 'installment', 'deposit', 'subscription')),
    status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'pending')),
    wishlist_item_id INTEGER REFERENCES wishlist_items(id) ON DELETE SET NULL,
    subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
    product_purchase_id INTEGER REFERENCES product_purchases(id) ON DELETE CASCADE,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

function ensureColumn(tableName: string, colName: string, colDef: string): void {
  const cols = db.prepare(`PRAGMA table_info('${tableName}')`).all() as Array<{name: string}>;
  if (!cols.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colDef}`);
  }
}

ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
ensureColumn('subscriptions', 'user_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('wishlist_items', 'user_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('wishlist_allocations', 'user_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('funding_accounts', 'user_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('product_purchases', 'user_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('payment_records', 'user_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('payment_records', 'product_purchase_id', 'INTEGER REFERENCES product_purchases(id) ON DELETE CASCADE');

// Migrate funding_accounts table if it still has a global UNIQUE(name) constraint instead of per-user uniqueness
const faSqlRow = db
  .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='funding_accounts'")
  .get() as {sql?: string} | undefined;
if (faSqlRow?.sql && faSqlRow.sql.includes('name TEXT NOT NULL UNIQUE')) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    CREATE TABLE funding_accounts_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT 'savings' CHECK (account_type IN ('savings', 'credit_card', 'paylater', 'personal_loan', 'other')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO funding_accounts_new (id, user_id, name, account_type, notes, created_at)
    SELECT id, user_id, name, account_type, notes, created_at FROM funding_accounts;
    DROP TABLE funding_accounts;
    ALTER TABLE funding_accounts_new RENAME TO funding_accounts;
  `);
  db.pragma('foreign_keys = ON');
}

function formatOffsetDate(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function todayString(): string {
  return formatOffsetDate(0);
}

export function recalculatePurchaseStatus(purchaseId: number): void {
  const purchase = db
    .prepare('SELECT id, total_price_idr FROM product_purchases WHERE id = ?')
    .get(purchaseId) as {id: number; total_price_idr: number} | undefined;
  if (!purchase) return;

  const row = db
    .prepare(
      "SELECT COALESCE(SUM(amount_idr), 0) as paid_sum FROM payment_records WHERE product_purchase_id = ? AND status = 'paid'"
    )
    .get(purchaseId) as {paid_sum: number};

  const nextStatus = row.paid_sum >= purchase.total_price_idr ? 'paid' : 'paying';
  db.prepare('UPDATE product_purchases SET status = ? WHERE id = ?').run(nextStatus, purchaseId);
}

export function assignOrphanDataToUser(userId: number): void {
  const tx = db.transaction(() => {
    db.prepare('UPDATE subscriptions SET user_id = ? WHERE user_id IS NULL').run(userId);
    db.prepare('UPDATE wishlist_items SET user_id = ? WHERE user_id IS NULL').run(userId);
    db.prepare('UPDATE wishlist_allocations SET user_id = ? WHERE user_id IS NULL').run(userId);
    db.prepare('UPDATE funding_accounts SET user_id = ? WHERE user_id IS NULL').run(userId);
    db.prepare('UPDATE product_purchases SET user_id = ? WHERE user_id IS NULL').run(userId);
    db.prepare('UPDATE payment_records SET user_id = ? WHERE user_id IS NULL').run(userId);

    // Ensure user settings defaults exist
    const budgetKey = `user_${userId}_monthly_wishlist_budget_idr`;
    const reminderKey = `user_${userId}_background_reminders_enabled`;
    const legacyBudget = db
      .prepare("SELECT value FROM settings WHERE key = 'monthly_wishlist_budget_idr'")
      .get() as {value: string} | undefined;

    db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
      budgetKey,
      legacyBudget?.value || '25000000'
    );
    db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(reminderKey, 'true');
  });
  tx();
}

export function seedStarterAccountsForUser(userId: number): void {
  const count = (
    db.prepare('SELECT COUNT(*) as cnt FROM funding_accounts WHERE user_id = ?').get(userId) as {
      cnt: number;
    }
  ).cnt;
  if (count === 0) {
    const insertAcct = db.prepare(
      'INSERT INTO funding_accounts (user_id, name, account_type, notes) VALUES (?, ?, ?, ?)'
    );
    insertAcct.run(userId, 'Emergency Fund', 'savings', 'Personal reserve for upfront purchases');
    insertAcct.run(userId, 'Credit Card', 'credit_card', 'Card balance to repay');
    insertAcct.run(userId, 'PayLater', 'paylater', 'Monthly paylater limit');
  }

  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
    `user_${userId}_monthly_wishlist_budget_idr`,
    '25000000'
  );
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
    `user_${userId}_background_reminders_enabled`,
    'true'
  );
}

export function runSubscriptionReminderCheck(targetUserId?: number): number {
  const today = todayString();
  const todayDate = new Date();
  const todayMidnight = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());

  const activeSubs = (
    targetUserId
      ? db
          .prepare(
            "SELECT id, user_id, name, provider, cost_idr, next_due_date, reminder_days_before FROM subscriptions WHERE status = 'active' AND user_id = ?"
          )
          .all(targetUserId)
      : db
          .prepare(
            "SELECT id, user_id, name, provider, cost_idr, next_due_date, reminder_days_before FROM subscriptions WHERE status = 'active' AND user_id IS NOT NULL"
          )
          .all()
  ) as Array<{
    id: number;
    user_id: number;
    name: string;
    provider: string;
    cost_idr: number;
    next_due_date: string;
    reminder_days_before: number;
  }>;

  let createdCount = 0;
  const insertReminder = db.prepare(`
    INSERT OR IGNORE INTO subscription_reminders
      (user_id, subscription_id, reminder_date, urgency, message)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    for (const sub of activeSubs) {
      const settingRow = db
        .prepare('SELECT value FROM settings WHERE key = ?')
        .get(`user_${sub.user_id}_background_reminders_enabled`) as {value: string} | undefined;
      if (settingRow && settingRow.value === 'false') {
        continue;
      }

      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sub.next_due_date);
      if (!match) continue;
      const due = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      const diffDays = Math.round((due.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24));

      if (diffDays <= sub.reminder_days_before) {
        const urgency = diffDays < 0 ? 'overdue' : 'due_soon';
        const formattedCost = new Intl.NumberFormat('id-ID', {
          style: 'currency',
          currency: 'IDR',
          maximumFractionDigits: 0,
        })
          .format(sub.cost_idr)
          .replace(/\u00a0/g, ' ');

        const timingText =
          diffDays < 0
            ? `overdue by ${Math.abs(diffDays)} day(s)`
            : diffDays === 0
            ? 'due today'
            : `due in ${diffDays} day(s)`;

        const message = `${sub.name} (${formattedCost}) is ${timingText}.`;
        const info = insertReminder.run(sub.user_id, sub.id, today, urgency, message);
        if (info.changes > 0) createdCount += 1;
      }
    }
  });

  tx();
  return createdCount;
}

export function seedInitialData(): void {
  const upsertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  upsertSetting.run('monthly_wishlist_budget_idr', '25000000');

  const accountCount = (db.prepare('SELECT COUNT(*) as cnt FROM funding_accounts').get() as {cnt: number}).cnt;
  if (accountCount === 0) {
    const insertAcct = db.prepare(
      'INSERT INTO funding_accounts (name, account_type, notes) VALUES (?, ?, ?)'
    );
    insertAcct.run('Emergency Fund (Jenius)', 'savings', 'Personal reserve borrowed for upfront purchases');
    insertAcct.run('BCA Credit Card', 'credit_card', '0% installment / card billing cycle');
    insertAcct.run('GoPayLater', 'paylater', 'Short-term monthly paylater limit');
    insertAcct.run('Family Reserve', 'personal_loan', 'Interest-free borrowing from family account');
  }

  const purchaseCount = (db.prepare('SELECT COUNT(*) as cnt FROM product_purchases').get() as {cnt: number}).cnt;
  const subCount = (db.prepare('SELECT COUNT(*) as cnt FROM subscriptions').get() as {cnt: number}).cnt;

  if (subCount === 0) {
    const seedCoreTx = db.transaction(() => {
      const insertSub = db.prepare(`
        INSERT INTO subscriptions
          (name, provider, category, cost_idr, billing_cycle, next_due_date, reminder_days_before, status, auto_pay, payment_method, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const sub1 = insertSub.run(
        'Biznet Home Internet 150Mbps',
        'Biznet',
        'Internet',
        375000,
        'monthly',
        formatOffsetDate(1),
        5,
        'active',
        0,
        'BCA Virtual Account',
        'Home fiber optic connection'
      ).lastInsertRowid;

      insertSub.run(
        'Netflix Premium 4K',
        'Netflix',
        'Streaming',
        186000,
        'monthly',
        formatOffsetDate(2),
        3,
        'active',
        1,
        'GoPay',
        'Shared family plan'
      );

      insertSub.run(
        'Spotify Duo',
        'Spotify',
        'Streaming',
        71400,
        'monthly',
        formatOffsetDate(6),
        3,
        'active',
        1,
        'OVO',
        'Music & podcasts'
      );

      insertSub.run(
        'iCloud+ 200GB',
        'Apple',
        'Cloud',
        45000,
        'monthly',
        formatOffsetDate(14),
        3,
        'active',
        1,
        'Mandiri Debit',
        'Photo & device backups'
      );

      insertSub.run(
        'Adobe Creative Cloud',
        'Adobe',
        'Software',
        1788000,
        'yearly',
        formatOffsetDate(27),
        7,
        'active',
        0,
        'Credit Card',
        'Annual photography & design suite'
      );

      const insertWish = db.prepare(`
        INSERT INTO wishlist_items
          (name, category, target_price_idr, allocated_budget_idr, priority, target_date, merchant, product_url, status, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const wish1 = insertWish.run(
        'Sony WH-1000XM5 Wireless Headphones',
        'Audio',
        4999000,
        4999000,
        'high',
        formatOffsetDate(10),
        'Sony Official Store (Tokopedia)',
        'https://www.tokopedia.com',
        'ready',
        'Budget target reached — ready to purchase during promo'
      ).lastInsertRowid;

      const wish2 = insertWish.run(
        'MacBook Air M3 16GB / 512GB',
        'Tech & Gear',
        18499000,
        11500000,
        'high',
        formatOffsetDate(75),
        'iBox Indonesia',
        'https://ibox.co.id',
        'saving',
        'Primary workstation upgrade fund'
      ).lastInsertRowid;

      const wish3 = insertWish.run(
        'Keychron Q1 Pro Mechanical Keyboard',
        'Home Office',
        2850000,
        1350000,
        'medium',
        formatOffsetDate(40),
        'Keychron Indonesia',
        'https://www.tokopedia.com',
        'saving',
        'Shell White / Banana switches'
      ).lastInsertRowid;

      const wish4 = insertWish.run(
        'Garmin Forerunner 265',
        'Fitness Gear',
        6999000,
        2000000,
        'low',
        formatOffsetDate(120),
        'Garmin Official Store',
        'https://www.blibli.com',
        'saving',
        'Running & marathon training watch'
      ).lastInsertRowid;

      const insertAlloc = db.prepare(`
        INSERT INTO wishlist_allocations (wishlist_item_id, amount_idr, note, allocated_at)
        VALUES (?, ?, ?, ?)
      `);

      insertAlloc.run(wish1, 2500000, 'Initial October allocation', formatOffsetDate(-32));
      insertAlloc.run(wish1, 2499000, 'Completed audio fund', formatOffsetDate(-5));
      insertAlloc.run(wish2, 7000000, 'Q4 savings transfer', formatOffsetDate(-25));
      insertAlloc.run(wish2, 4500000, 'December salary allocation', formatOffsetDate(-3));
      insertAlloc.run(wish3, 1350000, 'Desk setup budget slice', formatOffsetDate(-12));
      insertAlloc.run(wish4, 2000000, 'Fitness goal kickoff', formatOffsetDate(-18));

      db.prepare(`
        INSERT INTO payment_records
          (product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, subscription_id, notes)
        VALUES (?, 'Subscription', ?, ?, ?, ?, ?, 'subscription', 'paid', ?, ?)
      `).run(
        'Biznet Home Internet 150Mbps',
        375000,
        formatOffsetDate(-29),
        'BCA Virtual Account',
        'Biznet',
        'BZN-202611-901',
        sub1,
        'Previous month renewal'
      );
    });
    seedCoreTx();
  }

  if (purchaseCount === 0) {
    const seedPurchasesTx = db.transaction(() => {
      const emergencyAcct = db
        .prepare("SELECT id, name FROM funding_accounts WHERE name LIKE 'Emergency Fund%'")
        .get() as {id: number; name: string} | undefined;
      const ccAcct = db
        .prepare("SELECT id, name FROM funding_accounts WHERE name LIKE 'BCA Credit%'")
        .get() as {id: number; name: string} | undefined;

      const insertPurchase = db.prepare(`
        INSERT INTO product_purchases
          (product_name, category, merchant, total_price_idr, funding_account_id, borrowed_from_name, purchase_date, due_date, status, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const p1 = insertPurchase.run(
        'iPad Air M2 256GB Wi-Fi',
        'Tech & Gear',
        'iBox Indonesia',
        11499000,
        emergencyAcct?.id ?? null,
        emergencyAcct?.name ?? 'Emergency Fund (Jenius)',
        formatOffsetDate(-38),
        formatOffsetDate(25),
        'paying',
        'Borrowed upfront from emergency fund; paying back in stages'
      ).lastInsertRowid;

      const p2 = insertPurchase.run(
        'IKEA Markus Ergonomic Chair',
        'Home Office',
        'IKEA Indonesia',
        2999000,
        ccAcct?.id ?? null,
        ccAcct?.name ?? 'BCA Credit Card',
        formatOffsetDate(-15),
        formatOffsetDate(15),
        'paying',
        '2-part repayment to credit card balance'
      ).lastInsertRowid;

      const p3 = insertPurchase.run(
        'Dell UltraSharp 27" 4K Monitor',
        'Home Office',
        'Enterkomputer',
        7850000,
        emergencyAcct?.id ?? null,
        emergencyAcct?.name ?? 'Emergency Fund (Jenius)',
        formatOffsetDate(-45),
        formatOffsetDate(-10),
        'paid',
        'Settled back to emergency fund in 2 transfers'
      ).lastInsertRowid;

      const insertPay = db.prepare(`
        INSERT INTO payment_records
          (product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, product_purchase_id, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      insertPay.run(
        'iPad Air M2 256GB Wi-Fi',
        'Tech & Gear',
        4500000,
        formatOffsetDate(-35),
        'BCA Transfer',
        'iBox Indonesia',
        'REPAY-IPAD-01',
        'deposit',
        'paid',
        p1,
        'First repayment back to Emergency Fund'
      );

      insertPay.run(
        'iPad Air M2 256GB Wi-Fi',
        'Tech & Gear',
        3000000,
        formatOffsetDate(-12),
        'BCA Transfer',
        'iBox Indonesia',
        'REPAY-IPAD-02',
        'installment',
        'paid',
        p1,
        'Second repayment back to Emergency Fund'
      );

      insertPay.run(
        'IKEA Markus Ergonomic Chair',
        'Home Office',
        1500000,
        formatOffsetDate(-7),
        'BCA Mobile',
        'IKEA Indonesia',
        'CC-IKEA-01',
        'installment',
        'paid',
        p2,
        'First half repaid to credit card'
      );

      insertPay.run(
        'Dell UltraSharp 27" 4K Monitor',
        'Home Office',
        4000000,
        formatOffsetDate(-30),
        'Mandiri Transfer',
        'Enterkomputer',
        'DELL-PAY-01',
        'deposit',
        'paid',
        p3,
        'Initial repayment'
      );

      insertPay.run(
        'Dell UltraSharp 27" 4K Monitor',
        'Home Office',
        3850000,
        formatOffsetDate(-18),
        'Mandiri Transfer',
        'Enterkomputer',
        'DELL-PAY-02',
        'installment',
        'paid',
        p3,
        'Final payoff settlement'
      );

      recalculatePurchaseStatus(Number(p1));
      recalculatePurchaseStatus(Number(p2));
      recalculatePurchaseStatus(Number(p3));
    });
    seedPurchasesTx();
  }
}

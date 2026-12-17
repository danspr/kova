import {useCallback, useEffect, useState} from 'react';
import {
  BellRing,
  Bookmark,
  LayoutDashboard,
  Plus,
  Receipt,
  RefreshCw,
} from 'lucide-react';
import {OfflineIndicator} from './components/OfflineIndicator';
import {OverviewSection, type NavTab} from './components/OverviewSection';
import {PaymentsSection} from './components/PaymentsSection';
import {PWAInstallButton} from './components/PWAInstallButton';
import {SubscriptionsSection} from './components/SubscriptionsSection';
import {WishlistSection} from './components/WishlistSection';
import type {
  FundingAccountType,
  KovaDashboardPayload,
  PaymentRecord,
  PaymentStatus,
  PaymentType,
  ProductPurchase,
  Subscription,
  WishlistItem,
  WishlistPriority,
} from './types/kova';
import {getSubscriptionUrgency} from './utils/format';

const OFFLINE_CACHE_KEY = 'kova_dashboard_cache_v2';

async function apiJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...options,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as {error?: string};
      if (body.error) message = body.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [data, setData] = useState<KovaDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal triggers that can be invoked from Overview or Top Bar
  const [addSubOpen, setAddSubOpen] = useState(false);
  const [addWishOpen, setAddWishOpen] = useState(false);
  const [addPaymentOpen, setAddPaymentOpen] = useState(false);
  const [allocateTarget, setAllocateTarget] = useState<WishlistItem | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      const payload = await apiJson<KovaDashboardPayload>('/api/dashboard');
      setData(payload);
      setError(null);
      try {
        localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // ignore storage quota
      }
    } catch (err) {
      const cached = localStorage.getItem(OFFLINE_CACHE_KEY);
      if (cached) {
        try {
          setData(JSON.parse(cached) as KovaDashboardPayload);
          setError(null);
        } catch {
          setError(err instanceof Error ? err.message : 'Unable to load Kova data.');
        }
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load Kova data.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const urgentReminderCount = (data?.subscriptions || []).filter((s) => {
    if (s.status !== 'active') return false;
    const {urgency} = getSubscriptionUrgency(s);
    return urgency === 'overdue' || urgency === 'due_soon';
  }).length;

  // Subscriptions handlers
  const handleCreateSubscription = async (payload: Omit<Subscription, 'id' | 'created_at'>) => {
    await apiJson('/api/subscriptions', {method: 'POST', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleUpdateSubscription = async (id: number, payload: Partial<Subscription>) => {
    await apiJson(`/api/subscriptions/${id}`, {method: 'PUT', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleMarkSubscriptionPaid = async (sub: Subscription) => {
    await apiJson(`/api/subscriptions/${sub.id}/mark-paid`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    await loadDashboard();
  };

  const handleDeleteSubscription = async (id: number) => {
    await apiJson(`/api/subscriptions/${id}`, {method: 'DELETE'});
    await loadDashboard();
  };

  // Wishlist handlers
  const handleUpdateBudgetPool = async (monthly_wishlist_budget_idr: number) => {
    await apiJson('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({monthly_wishlist_budget_idr}),
    });
    await loadDashboard();
  };

  const handleCreateWishlist = async (payload: {
    name: string;
    category: string;
    target_price_idr: number;
    allocated_budget_idr: number;
    priority: WishlistPriority;
    target_date: string | null;
    merchant: string;
    product_url: string;
    notes: string;
  }) => {
    await apiJson('/api/wishlist', {method: 'POST', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleUpdateWishlist = async (id: number, payload: Partial<WishlistItem>) => {
    await apiJson(`/api/wishlist/${id}`, {method: 'PUT', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleAllocateWishlist = async (id: number, amount_idr: number, note: string) => {
    await apiJson(`/api/wishlist/${id}/allocate`, {
      method: 'POST',
      body: JSON.stringify({amount_idr, note}),
    });
    await loadDashboard();
  };

  const handlePurchaseWishlist = async (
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
  ) => {
    await apiJson(`/api/wishlist/${id}/purchase`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadDashboard();
  };

  const handleDeleteWishlist = async (id: number) => {
    await apiJson(`/api/wishlist/${id}`, {method: 'DELETE'});
    await loadDashboard();
  };

  // Funding accounts & borrowed purchases handlers
  const handleCreateFundingAccount = async (payload: {
    name: string;
    account_type: FundingAccountType;
    notes: string;
  }) => {
    await apiJson('/api/funding-accounts', {method: 'POST', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleDeleteFundingAccount = async (id: number) => {
    await apiJson(`/api/funding-accounts/${id}`, {method: 'DELETE'});
    await loadDashboard();
  };

  const handleCreatePurchase = async (payload: {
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
  }) => {
    await apiJson('/api/purchases', {method: 'POST', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleUpdatePurchase = async (id: number, payload: Partial<ProductPurchase>) => {
    await apiJson(`/api/purchases/${id}`, {method: 'PUT', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleDeletePurchase = async (id: number) => {
    await apiJson(`/api/purchases/${id}`, {method: 'DELETE'});
    await loadDashboard();
  };

  const handleAddPurchasePayment = async (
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
  ) => {
    await apiJson(`/api/purchases/${purchaseId}/payments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadDashboard();
  };

  // Standalone payment records handlers
  const handleCreatePayment = async (payload: {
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
  }) => {
    await apiJson('/api/payments', {method: 'POST', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleUpdatePayment = async (id: number, payload: Partial<PaymentRecord>) => {
    await apiJson(`/api/payments/${id}`, {method: 'PUT', body: JSON.stringify(payload)});
    await loadDashboard();
  };

  const handleDeletePayment = async (id: number) => {
    await apiJson(`/api/payments/${id}`, {method: 'DELETE'});
    await loadDashboard();
  };

  const handlePrimaryTopAction = () => {
    if (activeTab === 'subscriptions') {
      setAddSubOpen(true);
    } else if (activeTab === 'wishlist') {
      setAddWishOpen(true);
    } else {
      setActiveTab('payments');
      setAddPaymentOpen(true);
    }
  };

  const primaryActionLabel =
    activeTab === 'subscriptions'
      ? 'Add Subscription'
      : activeTab === 'wishlist'
      ? 'Add Wishlist'
      : 'New Purchase';

  const sectionMeta: Record<NavTab, {title: string; subtitle: string}> = {
    overview: {
      title: 'Overview',
      subtitle: 'IDR subscriptions, upcoming reminders, wishlist budgets, and ledger activity',
    },
    subscriptions: {
      title: 'Subscriptions & Reminders',
      subtitle: 'Recurring bills, reminder windows, and renewal payment logging',
    },
    wishlist: {
      title: 'Wishlist & Budget Allocation',
      subtitle: 'Target product prices and allocated IDR savings pots',
    },
    payments: {
      title: 'Purchases & Payment Tracking',
      subtitle: 'Buy products with borrowed account funds and track multi-step payments until paid',
    },
  };

  const navItems: {id: NavTab; label: string; icon: typeof LayoutDashboard; count?: number}[] = [
    {id: 'overview', label: 'Overview', icon: LayoutDashboard},
    {
      id: 'subscriptions',
      label: 'Subscriptions',
      icon: BellRing,
      count: urgentReminderCount > 0 ? urgentReminderCount : undefined,
    },
    {id: 'wishlist', label: 'Wishlist', icon: Bookmark},
    {
      id: 'payments',
      label: 'Payments',
      icon: Receipt,
      count:
        (data?.purchases || []).filter((p) => p.status === 'paying').length > 0
          ? (data?.purchases || []).filter((p) => p.status === 'paying').length
          : undefined,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="px-6 h-16 flex items-center gap-3 border-b border-slate-100">
          <img src="/icon.svg" alt="Kova" className="w-8 h-8 rounded-lg shrink-0" />
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Kova
          </span>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 px-4 py-5 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center justify-between text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span
                    className={`text-xs font-mono tabular-nums font-semibold ${
                      active ? 'text-teal-300' : 'text-amber-700'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-3">
          <PWAInstallButton />
          <p className="text-xs text-slate-400 text-center">IDR Ledger · Local SQLite</p>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/90 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="Kova" className="w-7 h-7 rounded-lg lg:hidden shrink-0" />
            <h1 className="font-display text-base lg:text-lg font-semibold text-slate-900 truncate">
              {sectionMeta[activeTab].title}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton compact />
            </div>
            <button
              type="button"
              onClick={handlePrimaryTopAction}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{primaryActionLabel}</span>
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          <p className="text-xs sm:text-sm text-slate-500 mb-6">
            {sectionMeta[activeTab].subtitle}
          </p>

          {loading ? (
            <div className="space-y-6" aria-busy="true" aria-label="Loading Kova dashboard">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-28 rounded-2xl border border-slate-200 bg-white animate-pulse"
                  />
                ))}
              </div>
              <div className="h-80 rounded-2xl border border-slate-200 bg-white animate-pulse" />
            </div>
          ) : error || !data ? (
            <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
              <p className="text-sm font-semibold text-slate-900">Unable to load Kova ledger</p>
              <p className="mt-1 text-xs text-slate-500">{error || 'Unknown server error.'}</p>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  void loadDashboard();
                }}
                className="mt-4 inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry</span>
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewSection
                  data={data}
                  onNavigate={setActiveTab}
                  onMarkSubscriptionPaid={handleMarkSubscriptionPaid}
                  onOpenAllocate={(item) => {
                    setActiveTab('wishlist');
                    setAllocateTarget(item);
                  }}
                  onOpenAddSubscription={() => {
                    setActiveTab('subscriptions');
                    setAddSubOpen(true);
                  }}
                  onOpenAddWishlist={() => {
                    setActiveTab('wishlist');
                    setAddWishOpen(true);
                  }}
                  onOpenAddPayment={() => {
                    setActiveTab('payments');
                    setAddPaymentOpen(true);
                  }}
                />
              )}

              {activeTab === 'subscriptions' && (
                <SubscriptionsSection
                  subscriptions={data.subscriptions}
                  onCreate={handleCreateSubscription}
                  onUpdate={handleUpdateSubscription}
                  onMarkPaid={handleMarkSubscriptionPaid}
                  onDelete={handleDeleteSubscription}
                  externalAddOpen={addSubOpen}
                  setExternalAddOpen={setAddSubOpen}
                />
              )}

              {activeTab === 'wishlist' && (
                <WishlistSection
                  items={data.wishlist}
                  allocations={data.allocations}
                  fundingAccounts={data.fundingAccounts}
                  monthlyBudgetIdr={data.settings.monthly_wishlist_budget_idr}
                  onUpdateBudgetPool={handleUpdateBudgetPool}
                  onCreate={handleCreateWishlist}
                  onUpdate={handleUpdateWishlist}
                  onAllocate={handleAllocateWishlist}
                  onPurchase={handlePurchaseWishlist}
                  onDelete={handleDeleteWishlist}
                  externalAddOpen={addWishOpen}
                  setExternalAddOpen={setAddWishOpen}
                  externalAllocateTarget={allocateTarget}
                  setExternalAllocateTarget={setAllocateTarget}
                />
              )}

              {activeTab === 'payments' && (
                <PaymentsSection
                  purchases={data.purchases}
                  fundingAccounts={data.fundingAccounts}
                  payments={data.payments}
                  wishlistItems={data.wishlist}
                  onCreatePurchase={handleCreatePurchase}
                  onUpdatePurchase={handleUpdatePurchase}
                  onDeletePurchase={handleDeletePurchase}
                  onAddPurchasePayment={handleAddPurchasePayment}
                  onCreateFundingAccount={handleCreateFundingAccount}
                  onDeleteFundingAccount={handleDeleteFundingAccount}
                  onCreatePayment={handleCreatePayment}
                  onUpdatePayment={handleUpdatePayment}
                  onDeletePayment={handleDeletePayment}
                  externalAddOpen={addPaymentOpen}
                  setExternalAddOpen={setAddPaymentOpen}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-4"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`relative flex flex-col items-center justify-center min-h-[44px] transition-colors ${
                active ? 'text-teal-700' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {item.count !== undefined && (
                  <span className="absolute -top-1.5 -right-2.5 text-[10px] font-mono font-bold text-amber-700">
                    {item.count}
                  </span>
                )}
              </div>
              <span className="mt-1 text-[10px] font-medium tracking-tight">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <OfflineIndicator />
    </div>
  );
}

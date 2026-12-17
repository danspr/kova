export type BillingCycle = 'monthly' | 'yearly' | 'weekly';
export type SubscriptionStatus = 'active' | 'paused' | 'cancelled';

export type WishlistPriority = 'high' | 'medium' | 'low';
export type WishlistStatus = 'saving' | 'ready' | 'purchased';

export type PaymentType = 'full' | 'installment' | 'deposit' | 'subscription';
export type PaymentStatus = 'paid' | 'pending';

export type FundingAccountType = 'savings' | 'credit_card' | 'paylater' | 'personal_loan' | 'other';
export type PurchasePayoffStatus = 'paying' | 'paid';

export type UserRole = 'admin' | 'user';

export interface UserProfile {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  created_at: string;
}

export interface Subscription {
  id: number;
  name: string;
  provider: string;
  category: string;
  cost_idr: number;
  billing_cycle: BillingCycle;
  next_due_date: string;
  reminder_days_before: number;
  status: SubscriptionStatus;
  auto_pay: number;
  payment_method: string;
  notes: string;
  created_at: string;
}

export interface SubscriptionReminder {
  id: number;
  subscription_id: number;
  subscription_name: string;
  provider: string;
  cost_idr: number;
  next_due_date: string;
  reminder_date: string;
  urgency: 'overdue' | 'due_soon';
  message: string;
  is_dismissed: number;
  created_at: string;
}

export interface WishlistItem {
  id: number;
  name: string;
  category: string;
  target_price_idr: number;
  allocated_budget_idr: number;
  priority: WishlistPriority;
  target_date: string | null;
  merchant: string;
  product_url: string;
  status: WishlistStatus;
  notes: string;
  created_at: string;
}

export interface WishlistAllocation {
  id: number;
  wishlist_item_id: number;
  amount_idr: number;
  note: string;
  allocated_at: string;
}

export interface FundingAccount {
  id: number;
  name: string;
  account_type: FundingAccountType;
  notes: string;
  created_at: string;
}

export interface ProductPurchase {
  id: number;
  product_name: string;
  category: string;
  merchant: string;
  total_price_idr: number;
  funding_account_id: number | null;
  borrowed_from_name: string;
  purchase_date: string;
  due_date: string | null;
  wishlist_item_id: number | null;
  status: PurchasePayoffStatus;
  notes: string;
  created_at: string;
}

export interface PaymentRecord {
  id: number;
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
  subscription_id: number | null;
  product_purchase_id: number | null;
  notes: string;
  created_at: string;
}

export interface KovaSettings {
  monthly_wishlist_budget_idr: number;
  background_reminders_enabled: boolean;
}

export interface KovaDashboardPayload {
  user: UserProfile;
  subscriptions: Subscription[];
  reminders: SubscriptionReminder[];
  wishlist: WishlistItem[];
  allocations: WishlistAllocation[];
  fundingAccounts: FundingAccount[];
  purchases: ProductPurchase[];
  payments: PaymentRecord[];
  settings: KovaSettings;
}

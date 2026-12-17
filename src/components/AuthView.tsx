import React, {useState} from 'react';
import {Lock, ShieldCheck} from 'lucide-react';
import type {UserProfile} from '../types/kova';
import {PWAInstallButton} from './PWAInstallButton';

interface AuthViewProps {
  hasAdmin: boolean;
  envAdminConfigured: boolean;
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  hasAdmin,
  envAdminConfigured,
  onAuthenticated,
}) => {
  const isFirstRunSetup = !hasAdmin && !envAdminConfigured;
  const [username, setUsername] = useState(isFirstRunSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(isFirstRunSetup ? 'Local Admin' : '');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = isFirstRunSetup ? '/api/auth/admin-setup' : '/api/auth/login';
      const body = isFirstRunSetup
        ? {
            username: username.trim() || 'admin',
            display_name: displayName.trim() || 'Local Admin',
            password,
          }
        : {
            username: username.trim(),
            password,
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'KovaSPA',
        },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as {token?: string; user?: UserProfile; error?: string};
      if (!res.ok || !data.token || !data.user) {
        setError(data.error || 'Authentication failed.');
        return;
      }
      onAuthenticated(data.token, data.user);
    } catch {
      setError('Unable to reach the Kova server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] pt-safe pb-safe bg-slate-50 text-slate-900 flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 shadow-xs">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="Kova" className="w-9 h-9 rounded-xl shrink-0" />
            <div>
              <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">Kova</h1>
              <p className="text-xs text-slate-500">IDR Ledger &amp; Subscriptions</p>
            </div>
          </div>
          <PWAInstallButton compact />
        </div>

        <div className="mt-6 border-t border-slate-100 pt-5">
          <h2 className="font-display text-base font-semibold text-slate-900">
            {isFirstRunSetup ? 'Setup Default Local Admin' : 'Sign In'}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {isFirstRunSetup
              ? 'Configure your default local admin password here, or set ADMIN_USERNAME and ADMIN_PASSWORD in environment secrets.'
              : 'Sign in with your default local admin account or a user registered by the local admin.'}
          </p>
        </div>

        {isFirstRunSetup && (
          <div className="mt-4 rounded-xl border border-teal-100 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-800">
            First-run local setup: choose a password for the local admin to secure this Kova workspace.
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="auth-username" className="block text-xs font-medium text-slate-700 mb-1.5">
              {isFirstRunSetup ? 'Admin Username' : 'Username'}
            </label>
            <input
              id="auth-username"
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={isFirstRunSetup ? 'admin' : 'Enter your username'}
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          {isFirstRunSetup && (
            <div>
              <label
                htmlFor="auth-displayname"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Display Name
              </label>
              <input
                id="auth-displayname"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Local Admin"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1.5">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              autoComplete={isFirstRunSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-xl border border-slate-200 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[46px] rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
          >
            {isFirstRunSetup ? (
              <ShieldCheck className="w-4 h-4" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
            <span>
              {submitting
                ? 'Please wait...'
                : isFirstRunSetup
                ? 'Save Local Admin & Enter'
                : 'Sign In to Kova'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
};

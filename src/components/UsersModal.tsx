import React, {useCallback, useEffect, useState} from 'react';
import {KeyRound, LogOut, ShieldCheck, Trash2, UserPlus, Users} from 'lucide-react';
import type {UserProfile, UserRole} from '../types/kova';
import {ModalSheet} from './ModalSheet';

interface UsersModalProps {
  open: boolean;
  onClose: () => void;
  currentUser: UserProfile;
  authToken: string | null;
  onSignOut: () => void;
}

export const UsersModal: React.FC<UsersModalProps> = ({
  open,
  onClose,
  currentUser,
  authToken,
  onSignOut,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('user');
  const [submitting, setSubmitting] = useState(false);
  const [resetTargetId, setResetTargetId] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const buildAuthHeaders = useCallback(
    (includeJson = false): Record<string, string> => {
      const headers: Record<string, string> = {'X-Requested-With': 'KovaSPA'};
      if (includeJson) headers['Content-Type'] = 'application/json';
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      return headers;
    },
    [authToken]
  );

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    try {
      const res = await fetch('/api/users', {
        credentials: 'same-origin',
        headers: buildAuthHeaders(false),
      });
      if (res.ok) {
        const list = (await res.json()) as UserProfile[];
        if (Array.isArray(list)) setUsers(list);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingUsers(false);
    }
  }, [isAdmin, buildAuthHeaders]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSuccess(null);
    setResetTargetId(null);
    setResetPassword('');
    if (isAdmin) {
      void loadUsers();
    }
  }, [open, isAdmin, loadUsers]);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          username: username.trim(),
          display_name: displayName.trim() || username.trim(),
          password,
          role,
        }),
      });
      const body = (await res.json()) as UserProfile & {error?: string};
      if (!res.ok) {
        setError(body.error || 'Unable to register user.');
        return;
      }
      setUsers((prev) => [...prev, body]);
      setUsername('');
      setDisplayName('');
      setPassword('');
      setRole('user');
      setSuccess(`Registered "${body.username}". They can now sign in using their username and password.`);
    } catch {
      setError('Failed to connect to server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (userId: number, targetUsername: string) => {
    if (!isAdmin) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/users/${userId}/password`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({password: resetPassword}),
      });
      const body = (await res.json()) as {updated?: boolean; error?: string};
      if (!res.ok) {
        setError(body.error || 'Unable to update password.');
        return;
      }
      setResetTargetId(null);
      setResetPassword('');
      setSuccess(`Updated password for @${targetUsername}.`);
    } catch {
      setError('Failed to connect to server.');
    }
  };

  const handleDeleteUser = async (userId: number, targetUsername: string) => {
    if (!isAdmin || userId === currentUser.id) return;
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/users/${userId}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: buildAuthHeaders(false),
      });
      const body = (await res.json()) as {deleted?: boolean; error?: string};
      if (!res.ok) {
        setError(body.error || 'Unable to remove user.');
        return;
      }
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      setSuccess(`Removed user @${targetUsername}.`);
    } catch {
      setError('Failed to connect to server.');
    }
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={isAdmin ? 'Local Admin · User Management' : 'Account'}
      subtitle={`Signed in as ${currentUser.display_name} (@${currentUser.username})`}
    >
      <div className="space-y-6">
        {/* Current Session & Sign Out */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold text-slate-900 truncate">
                {currentUser.display_name}
              </p>
              <span
                className={`text-[11px] font-semibold uppercase tracking-wide ${
                  isAdmin ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                {isAdmin ? 'Local Admin' : 'User'}
              </span>
            </div>
            <p className="text-xs text-slate-500 font-mono">@{currentUser.username}</p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>

        {!isAdmin ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-xs text-slate-600">
            Account registration is managed exclusively by the local admin. Contact your local admin if you need a new user account or password update.
          </div>
        ) : (
          <>
            {/* Register User Form (Admin Only) */}
            <form onSubmit={handleAddUser} className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <UserPlus className="w-4 h-4 text-teal-700" />
                <span>Register New User</span>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-800">
                  {error}
                </div>
              )}
              {success && (
                <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-800">
                  {success}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. nadia"
                    className="w-full min-h-[42px] px-3 py-1.5 text-sm rounded-xl border border-slate-200 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Nadia"
                    className="w-full min-h-[42px] px-3 py-1.5 text-sm rounded-xl border border-slate-200 text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full min-h-[42px] px-3 py-1.5 text-sm rounded-xl border border-slate-200 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="w-full min-h-[42px] px-3 py-1.5 text-sm rounded-xl border border-slate-200 text-slate-900 bg-white"
                  >
                    <option value="user">User</option>
                    <option value="admin">Local Admin</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-xl bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
              >
                {submitting ? 'Registering User...' : 'Register User'}
              </button>
            </form>

            {/* Registered Users List (Admin Only) */}
            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-2">
                <Users className="w-4 h-4 text-slate-500" />
                <span>Registered Users ({users.length})</span>
              </div>
              {loadingUsers ? (
                <p className="text-xs text-slate-400 py-2">Loading users...</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <div key={u.id} className="py-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-medium text-slate-900">{u.display_name}</span>{' '}
                          <span className="font-mono text-slate-500">@{u.username}</span>{' '}
                          <span
                            className={`ml-1 text-[11px] font-semibold uppercase tracking-wide ${
                              u.role === 'admin' ? 'text-teal-700' : 'text-slate-400'
                            }`}
                          >
                            {u.role === 'admin' ? 'Admin' : 'User'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {u.id === currentUser.id && (
                            <span className="inline-flex items-center gap-1 text-teal-700 font-medium mr-1">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              You
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetId(resetTargetId === u.id ? null : u.id);
                              setResetPassword('');
                            }}
                            title="Reset password"
                            aria-label={`Reset password for ${u.username}`}
                            className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          {u.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u.id, u.username)}
                              title="Remove user"
                              aria-label={`Remove ${u.username}`}
                              className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {resetTargetId === u.id && (
                        <div className="flex items-center gap-2 pl-2">
                          <input
                            type="password"
                            minLength={6}
                            value={resetPassword}
                            onChange={(e) => setResetPassword(e.target.value)}
                            placeholder="New password (min 6 chars)"
                            className="flex-1 min-h-[38px] px-3 py-1 text-xs rounded-lg border border-slate-200 text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => handleResetPassword(u.id, u.username)}
                            disabled={resetPassword.length < 6}
                            className="min-h-[38px] px-3 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            Update
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </ModalSheet>
  );
};

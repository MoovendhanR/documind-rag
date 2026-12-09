import { can, type Permission, type SessionUser } from '@documind/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, onSession, refreshSession, setSession, type AuthResponse } from './api';

interface AuthState {
  user: SessionUser | null;
  loading: boolean;
  login(email: string, password: string): Promise<void>;
  register(input: { name: string; email: string; password: string; workspaceName: string }): Promise<void>;
  loginWithGoogle(credential: string): Promise<void>;
  switchWorkspace(tenantId: string): Promise<void>;
  logout(): Promise<void>;
  can(permission: Permission): boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  useEffect(() => {
    onSession(setUser);
    // Restore the session from the refresh cookie on page load.
    refreshSession().finally(() => setLoading(false));
  }, []);

  const start = (auth: AuthResponse) => {
    queryClient.clear(); // never show one workspace's cached data in another
    setSession(auth);
  };

  const value: AuthState = {
    user,
    loading,
    login: async (email, password) => start(await api.post<AuthResponse>('/auth/login', { email, password })),
    register: async (input) => start(await api.post<AuthResponse>('/auth/register', input)),
    loginWithGoogle: async (credential) => start(await api.post<AuthResponse>('/auth/google', { credential })),
    switchWorkspace: async (tenantId) => start(await api.post<AuthResponse>('/auth/switch', { tenantId })),
    logout: async () => {
      await api.post('/auth/logout').catch(() => undefined);
      queryClient.clear();
      setSession(null);
    },
    can: (permission) => Boolean(user && can(user.role, permission)),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

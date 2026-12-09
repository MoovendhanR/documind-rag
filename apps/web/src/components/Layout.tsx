import type { Permission } from '@documind/shared';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, FileText, LogOut, MessageSquareText, ScrollText, Sparkles, Users } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { cn, Select } from './ui';

const NAV: { to: string; label: string; icon: typeof FileText; permission: Permission }[] = [
  { to: '/', label: 'Ask', icon: MessageSquareText, permission: 'chat:ask' },
  { to: '/documents', label: 'Documents', icon: FileText, permission: 'documents:read' },
  { to: '/review', label: 'Review queue', icon: ClipboardCheck, permission: 'answers:review' },
  { to: '/members', label: 'Members', icon: Users, permission: 'documents:read' },
  { to: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit:read' },
];

export function Layout() {
  const { user, can, logout, switchWorkspace } = useAuth();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<{ workspaces: { id: string; name: string; role: string }[] }>('/auth/me'),
  });
  if (!user) return null;

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-slate-200 bg-white md:w-64 md:border-b-0 md:border-r">
        <div className="flex items-center gap-2 px-5 py-4">
          <Sparkles className="size-5 text-brand-600" aria-hidden />
          <span className="text-lg font-semibold">DocuMind</span>
        </div>

        <div className="px-4 pb-3">
          {me.data && me.data.workspaces.length > 1 ? (
            <Select aria-label="Workspace" value={user.tenantId} onChange={(e) => switchWorkspace(e.target.value)}>
              {me.data.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          ) : (
            <p className="truncate rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700">{user.tenantName}</p>
          )}
        </div>

        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible">
          {NAV.filter((item) => can(item.permission)).map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium',
                  isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100',
                )
              }
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto hidden border-t border-slate-200 p-4 md:block">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-xs text-slate-500">
            {user.email} · <span className="capitalize">{user.role}</span>
          </p>
          <button onClick={logout} className="mt-3 inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900">
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 py-6 md:px-10 md:py-8">
        <Outlet />
      </main>
    </div>
  );
}

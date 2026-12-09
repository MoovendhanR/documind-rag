import type { Role } from '@documind/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import type { FormEvent } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Badge, Button, Card, ErrorText, Input, PageHeader, Select } from '../components/ui';

interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
}

const ROLE_HELP: Record<Exclude<Role, 'owner'>, string> = {
  admin: 'Admin: manage members, review answers, read the audit log',
  member: 'Member: upload documents and ask questions',
  viewer: 'Viewer: ask questions only',
};

export function MembersPage() {
  const { user, can } = useAuth();
  const manage = can('members:manage');
  const queryClient = useQueryClient();
  const members = useQuery({ queryKey: ['members'], queryFn: () => api.get<Member[]>('/api/members') });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['members'] });

  const add = useMutation({ mutationFn: (body: { email: string; role: string }) => api.post('/api/members', body), onSuccess: refresh });
  const change = useMutation({ mutationFn: ({ id, role }: { id: string; role: string }) => api.patch(`/api/members/${id}`, { role }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/api/members/${id}`), onSuccess: refresh });

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form)) as { email: string; role: string };
    add.mutate(data, { onSuccess: () => form.reset() });
  }

  return (
    <>
      <PageHeader title="Members" description="Everyone in this workspace and what they're allowed to do." />

      {manage && (
        <Card className="mb-6 p-5">
          <form onSubmit={onAdd} className="flex flex-wrap items-end gap-3">
            <div className="min-w-60 flex-1">
              <label htmlFor="member-email" className="mb-1 block text-sm font-medium text-slate-700">
                Add someone who already has a DocuMind account
              </label>
              <Input id="member-email" name="email" type="email" required placeholder="teammate@company.com" />
            </div>
            <Select name="role" aria-label="Role" defaultValue="member" className="w-40">
              <option value="admin">Admin</option>
              <option value="member">Member</option>
              <option value="viewer">Viewer</option>
            </Select>
            <Button type="submit" loading={add.isPending}>
              <UserPlus className="size-4" /> Add
            </Button>
          </form>
          <ul className="mt-3 space-y-0.5 text-xs text-slate-500">
            {Object.values(ROLE_HELP).map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
          <div className="mt-2">
            <ErrorText error={add.error ?? change.error ?? remove.error} />
          </div>
        </Card>
      )}

      <Card className="divide-y divide-slate-100">
        {members.data?.map((m) => {
          const editable = manage && m.role !== 'owner' && m.userId !== user?.id;
          return (
            <div key={m.userId} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {m.name} {m.userId === user?.id && <span className="text-slate-400">(you)</span>}
                </p>
                <p className="truncate text-xs text-slate-500">{m.email}</p>
              </div>
              {editable ? (
                <>
                  <Select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => change.mutate({ id: m.userId, role: e.target.value })} className="w-32">
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                    <option value="viewer">Viewer</option>
                  </Select>
                  <Button variant="ghost" onClick={() => confirm(`Remove ${m.name} from this workspace?`) && remove.mutate(m.userId)}>
                    Remove
                  </Button>
                </>
              ) : (
                <Badge tone={m.role === 'owner' ? 'blue' : 'gray'}>{m.role}</Badge>
              )}
            </div>
          );
        })}
      </Card>
    </>
  );
}

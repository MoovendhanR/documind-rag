import type { AuditLogDto } from '@documind/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { Badge, Button, Card, ErrorText, PageHeader, Select } from '../components/ui';

const PAGE = 50;
const FILTERS = [
  ['', 'All activity'],
  ['auth.', 'Sign-ins and sessions'],
  ['document.', 'Documents'],
  ['question.', 'Questions'],
  ['answer.', 'Reviews'],
  ['member.', 'Members'],
] as const;

export function AuditPage() {
  const [action, setAction] = useState('');
  const logs = useInfiniteQuery({
    queryKey: ['audit', action],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(PAGE) });
      if (action) params.set('action', action);
      if (pageParam) params.set('before', pageParam);
      return api.get<AuditLogDto[]>(`/api/audit?${params}`);
    },
    // Keyset pagination: the next page starts below the oldest id we have.
    getNextPageParam: (last) => (last.length === PAGE ? last.at(-1)!.id : undefined),
  });
  const rows = logs.data?.pages.flat() ?? [];

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every sign-in, upload, question and review in this workspace. Entries can't be edited or deleted."
        actions={
          <Select aria-label="Filter" value={action} onChange={(e) => setAction(e.target.value)} className="w-56">
            {FILTERS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        }
      />
      <ErrorText error={logs.error} />
      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">When</th>
              <th className="px-4 py-3">Who</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{new Date(r.createdAt).toLocaleString()}</td>
                <td className="px-4 py-2.5">{r.actor ?? 'System'}</td>
                <td className="px-4 py-2.5">
                  <Badge tone={r.action.includes('reused') || r.action.includes('failed') ? 'red' : 'gray'}>{r.action}</Badge>
                </td>
                <td className="max-w-md truncate px-4 py-2.5 font-mono text-xs text-slate-500">
                  {Object.keys(r.metadata).length ? JSON.stringify(r.metadata) : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {logs.hasNextPage && (
        <div className="mt-4 text-center">
          <Button variant="secondary" loading={logs.isFetchingNextPage} onClick={() => logs.fetchNextPage()}>
            Load older entries
          </Button>
        </div>
      )}
    </>
  );
}

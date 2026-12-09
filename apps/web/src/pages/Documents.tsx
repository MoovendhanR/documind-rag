import type { DocumentDto } from '@documind/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { FileText, RotateCw, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Badge, Button, Card, cn, EmptyState, ErrorText, PageHeader } from '../components/ui';

const STATUS_TONE = { queued: 'gray', processing: 'blue', ready: 'green', failed: 'red' } as const;

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const col = createColumnHelper<DocumentDto>();

export function DocumentsPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const docs = useQuery({
    queryKey: ['documents'],
    queryFn: () => api.get<DocumentDto[]>('/api/documents'),
    // Poll only while something is still being indexed.
    refetchInterval: (q) => (q.state.data?.some((d) => d.status === 'queued' || d.status === 'processing') ? 1500 : false),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['documents'] });

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const body = new FormData();
        body.append('file', file);
        await api.post('/api/documents', body);
      }
    },
    onSettled: refresh,
  });
  const reprocess = useMutation({ mutationFn: (id: string) => api.post(`/api/documents/${id}/reprocess`), onSettled: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/api/documents/${id}`), onSettled: refresh });

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) upload.mutate([...e.dataTransfer.files]);
  };

  const columns = [
    col.accessor('title', {
      header: 'Document',
      cell: (c) => (
        <div>
          <p className="font-medium text-slate-900">{c.getValue()}</p>
          <p className="text-xs text-slate-500">{c.row.original.filename}</p>
        </div>
      ),
    }),
    col.accessor('status', {
      header: 'Status',
      cell: (c) => (
        <div>
          <Badge tone={STATUS_TONE[c.getValue()]}>{c.getValue()}</Badge>
          {c.row.original.error && <p className="mt-1 max-w-56 text-xs text-red-600">{c.row.original.error}</p>}
        </div>
      ),
    }),
    col.accessor('chunkCount', { header: 'Chunks' }),
    col.accessor('sizeBytes', { header: 'Size', cell: (c) => formatSize(c.getValue()) }),
    col.accessor('uploadedBy', { header: 'Uploaded by' }),
    col.accessor('createdAt', { header: 'Added', cell: (c) => new Date(c.getValue()).toLocaleDateString() }),
    col.display({
      id: 'actions',
      cell: ({ row }) => (
        <div className="flex justify-end gap-1">
          {can('documents:write') && row.original.status === 'failed' && (
            <Button variant="ghost" aria-label="Retry" onClick={() => reprocess.mutate(row.original.id)}>
              <RotateCw className="size-4" />
            </Button>
          )}
          {can('documents:delete') && (
            <Button
              variant="ghost"
              aria-label={`Delete ${row.original.title}`}
              onClick={() => confirm(`Delete "${row.original.title}"? Its answers stay in history.`) && remove.mutate(row.original.id)}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
      ),
    }),
  ];

  const table = useReactTable({ data: docs.data ?? [], columns, getCoreRowModel: getCoreRowModel() });

  return (
    <>
      <PageHeader title="Documents" description="Upload PDFs, text or Markdown. Each file is split into chunks and indexed for search." />

      {can('documents:write') && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'mb-6 flex flex-col items-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition',
            dragging ? 'border-brand-500 bg-brand-50' : 'border-slate-300 bg-white',
          )}
        >
          <Upload className="size-6 text-slate-400" aria-hidden />
          <p className="mt-2 text-sm text-slate-600">Drag files here, or</p>
          <Button variant="secondary" className="mt-2" loading={upload.isPending} onClick={() => fileInput.current?.click()}>
            Choose files
          </Button>
          <p className="mt-2 text-xs text-slate-400">PDF, TXT or MD · emails, phone numbers and ID numbers are masked before indexing</p>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".pdf,.txt,.md,.markdown"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) upload.mutate([...e.target.files]);
              e.target.value = '';
            }}
          />
          <div className="mt-2">
            <ErrorText error={upload.error} />
          </div>
        </div>
      )}

      <Card className="overflow-x-auto">
        {docs.data?.length === 0 ? (
          <EmptyState icon={<FileText className="size-8" />} title="No documents yet">
            Upload a policy, handbook or FAQ, then ask questions about it.
          </EmptyState>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs font-medium uppercase tracking-wide text-slate-500">
              {table.getHeaderGroups().map((g) => (
                <tr key={g.id}>
                  {g.headers.map((h) => (
                    <th key={h.id} className="px-4 py-3">
                      {flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-100">
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id}>
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-4 py-3 align-top text-slate-600">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

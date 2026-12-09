import type { AnswerDto, AnswerStatus } from '@documind/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCheck, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorText, Input, PageHeader, Select } from '../components/ui';

const TONE: Record<AnswerStatus, 'amber' | 'green' | 'red' | 'gray'> = {
  pending_review: 'amber',
  approved: 'green',
  auto_approved: 'gray',
  rejected: 'red',
};

function AnswerCard({ answer }: { answer: AnswerDto }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: (action: 'approve' | 'reject') => api.post(`/api/answers/${answer.id}/${action}`, note ? { note } : {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['answers'] }),
  });

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-medium text-slate-900">{answer.question}</p>
        <Badge tone={TONE[answer.status]}>{answer.status.replace('_', ' ')}</Badge>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{answer.answer}</p>
      <p className="mt-3 text-xs text-slate-500">
        Asked by {answer.askedBy} · {new Date(answer.createdAt).toLocaleString()} · confidence {Math.round(answer.confidence * 100)}% ·{' '}
        {answer.citations.length} source{answer.citations.length === 1 ? '' : 's'}
      </p>
      {answer.reviewNote && <p className="mt-2 text-xs text-slate-600">Note from {answer.reviewedBy}: {answer.reviewNote}</p>}

      {answer.status === 'pending_review' && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <Input aria-label="Review note" placeholder="Optional note" value={note} onChange={(e) => setNote(e.target.value)} className="max-w-sm flex-1" />
          <Button onClick={() => decide.mutate('approve')} loading={decide.isPending && decide.variables === 'approve'}>
            <Check className="size-4" /> Approve
          </Button>
          <Button variant="danger" onClick={() => decide.mutate('reject')} loading={decide.isPending && decide.variables === 'reject'}>
            <X className="size-4" /> Reject
          </Button>
          <ErrorText error={decide.error} />
        </div>
      )}
    </Card>
  );
}

export function ReviewPage() {
  const [status, setStatus] = useState<AnswerStatus | ''>('pending_review');
  const answers = useQuery({
    queryKey: ['answers', status],
    queryFn: () => api.get<AnswerDto[]>(`/api/answers${status ? `?status=${status}` : ''}`),
  });

  return (
    <>
      <PageHeader
        title="Review queue"
        description="Answers with weak sources or no citations wait here for a person to check them."
        actions={
          <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as AnswerStatus | '')} className="w-48">
            <option value="pending_review">Waiting for review</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="auto_approved">Auto-approved</option>
            <option value="">All answers</option>
          </Select>
        }
      />
      <ErrorText error={answers.error} />
      {answers.data?.length === 0 ? (
        <Card>
          <EmptyState icon={<ClipboardCheck className="size-8" />} title="Nothing here">
            {status === 'pending_review' ? 'Every answer so far was well supported by your documents.' : 'No answers with this status.'}
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          {answers.data?.map((a) => <AnswerCard key={a.id} answer={a} />)}
        </div>
      )}
    </>
  );
}

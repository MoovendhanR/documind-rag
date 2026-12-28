import type { AnswerStatus, Citation } from '@documind/shared';
import { AlertCircle, ArrowUp, BookOpen, Check, Copy, Square, Trash2 } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { streamAnswer } from '../lib/chat';
import { copyText } from '../lib/clipboard';
import { Badge, Button, Card, cn } from '../components/ui';

interface Turn {
  question: string;
  answer: string;
  citations: Citation[];
  status?: AnswerStatus;
  confidence?: number;
  error?: string;
  streaming: boolean;
}

const EXAMPLES = ['What is our refund policy?', 'How long does shipping take?', 'Summarise the key points of the handbook'];

/** Turns "[1]" markers in the answer into links that highlight the matching source. */
function withCitations(text: string, onCite: (ref: number) => void): ReactNode[] {
  return text.split(/(\[\d+\])/g).map((part, i) => {
    const m = /^\[(\d+)\]$/.exec(part);
    if (!m) return <Fragment key={i}>{part}</Fragment>;
    const ref = Number(m[1]);
    return (
      <button
        key={i}
        onClick={() => onCite(ref)}
        className="mx-0.5 inline-flex size-5 items-center justify-center rounded bg-brand-100 align-text-top text-[11px] font-semibold text-brand-700 hover:bg-brand-500 hover:text-white"
        aria-label={`Show source ${ref}`}
      >
        {ref}
      </button>
    );
  });
}

function TurnView({ turn }: { turn: Turn }) {
  const [active, setActive] = useState<number | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const cited = turn.citations.filter((c) => turn.answer.includes(`[${c.ref}]`));
  const shown = cited.length ? cited : turn.citations.slice(0, 3);

  useEffect(() => {
    if (copyStatus === 'idle') return;
    const timer = window.setTimeout(() => setCopyStatus('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  async function copyAnswer() {
    try {
      await copyText(turn.answer);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('error');
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2.5 text-sm text-white">{turn.question}</p>
      </div>
      <Card className="p-5">
        {!turn.streaming && turn.answer && !turn.error && (
          <div className="mb-3 flex justify-end">
            <Button
              variant="ghost"
              onClick={() => void copyAnswer()}
              aria-label={copyStatus === 'copied' ? 'Answer copied' : copyStatus === 'error' ? 'Unable to copy answer' : 'Copy answer'}
            >
              {copyStatus === 'copied' ? (
                <Check className="size-4" aria-hidden />
              ) : copyStatus === 'error' ? (
                <AlertCircle className="size-4" aria-hidden />
              ) : (
                <Copy className="size-4" aria-hidden />
              )}
              {copyStatus === 'copied' ? 'Copied' : copyStatus === 'error' ? 'Copy failed' : 'Copy answer'}
            </Button>
          </div>
        )}
        {turn.error ? (
          <p className="text-sm text-red-600">{turn.error}</p>
        ) : (
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
            {withCitations(turn.answer, setActive)}
            {turn.streaming && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-slate-400 align-text-bottom" />}
          </p>
        )}

        {!turn.streaming && turn.status && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {turn.status === 'pending_review' ? (
              <Badge tone="amber">Low confidence · sent for review</Badge>
            ) : (
              <Badge tone="green">Grounded in your documents</Badge>
            )}
            {turn.confidence !== undefined && turn.confidence > 0 && <span>Confidence {Math.round(turn.confidence * 100)}%</span>}
          </div>
        )}

        {shown.length > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
              <BookOpen className="size-3.5" aria-hidden /> Sources
            </p>
            <ul className="space-y-2">
              {shown.map((c) => (
                <li
                  key={c.chunkId}
                  className={cn(
                    'rounded-lg border px-3 py-2 text-xs transition',
                    active === c.ref ? 'border-brand-500 bg-brand-50' : 'border-slate-200',
                  )}
                >
                  <p className="font-medium text-slate-700">
                    [{c.ref}] {c.documentTitle}
                    {c.page ? ` · page ${c.page}` : ''}
                  </p>
                  <p className="mt-1 line-clamp-3 text-slate-500">{c.snippet}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}

export function ChatPage() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const busy = turns.at(-1)?.streaming ?? false;

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns]);
  useEffect(
    () => () => {
      abort.current?.abort();
    },
    [],
  );

  const update = (fn: (t: Turn) => Turn) =>
    setTurns((all) => {
      const current = all.at(-1);
      return current ? [...all.slice(0, -1), fn(current)] : all;
    });

  function clearChat() {
    if (!window.confirm('Clear this chat and stop any answer in progress?')) return;
    abort.current?.abort();
    abort.current = null;
    setTurns([]);
    setQuestion('');
  }

  async function ask(q: string) {
    const text = q.trim();
    if (text.length < 3 || busy) return;
    setQuestion('');
    setTurns((all) => [...all, { question: text, answer: '', citations: [], streaming: true }]);
    abort.current = new AbortController();
    try {
      await streamAnswer(
        { question: text },
        (e) => {
          if (e.type === 'sources') update((t) => ({ ...t, citations: e.citations }));
          else if (e.type === 'token') update((t) => ({ ...t, answer: t.answer + e.text }));
          else if (e.type === 'done') update((t) => ({ ...t, status: e.status, confidence: e.confidence }));
          else update((t) => ({ ...t, error: e.message }));
        },
        abort.current.signal,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) update((t) => ({ ...t, error: 'Connection lost. Try again.' }));
    } finally {
      update((t) => ({ ...t, streaming: false }));
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      <div className="flex-1 space-y-8 pb-6">
        {turns.length > 0 && (
          <div className="flex justify-end">
            <Button variant="ghost" onClick={clearChat} aria-label="Clear chat">
              <Trash2 className="size-4" aria-hidden />
              Clear chat
            </Button>
          </div>
        )}
        {turns.length === 0 ? (
          <div className="pt-10 text-center">
            <h1 className="text-2xl font-semibold">Ask your documents</h1>
            <p className="mt-2 text-sm text-slate-500">Answers come only from your workspace's files, with numbered sources you can check.</p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((ex) => (
                <button key={ex} onClick={() => ask(ex)} className="rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-sm text-slate-600 hover:border-brand-500 hover:text-brand-700">
                  {ex}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((t, i) => <TurnView key={i} turn={t} />)
        )}
        <div ref={bottom} />
      </div>

      <form onSubmit={onSubmit} className="sticky bottom-4 flex items-end gap-2 rounded-2xl border border-slate-300 bg-white p-2 shadow-lg">
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ask(question);
            }
          }}
          rows={1}
          maxLength={2000}
          placeholder="Ask a question about your documents…"
          aria-label="Question"
          className="max-h-40 flex-1 resize-none bg-transparent px-2 py-2 text-sm focus:outline-none"
        />
        {busy ? (
          <Button type="button" variant="secondary" onClick={() => abort.current?.abort()} aria-label="Stop">
            <Square className="size-4" />
          </Button>
        ) : (
          <Button type="submit" disabled={question.trim().length < 3} aria-label="Ask">
            <ArrowUp className="size-4" />
          </Button>
        )}
      </form>
    </div>
  );
}

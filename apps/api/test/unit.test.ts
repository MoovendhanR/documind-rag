import { can } from '@documind/shared';
import { describe, expect, it } from 'vitest';
import { redactPii } from '../src/lib/redact';
import { fakeEmbedding } from '../src/llm/fake';
import { chunkPages, stripMarkdown } from '../src/rag/chunker';
import { NOT_FOUND_ANSWER, scoreAnswer } from '../src/rag/prompt';
import type { RetrievedChunk } from '../src/rag/retrieve';

describe('chunkPages', () => {
  it('keeps short pages as one chunk and remembers the page number', () => {
    const chunks = chunkPages([{ page: 3, text: 'Refunds take 7 days.\n\nContact support.' }]);
    expect(chunks).toEqual([{ ordinal: 0, page: 3, content: 'Refunds take 7 days. Contact support.' }]);
  });

  it('splits long text into overlapping chunks under the size limit', () => {
    const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} explains a policy detail.`).join(' ');
    const chunks = chunkPages([{ page: 1, text }], { maxChars: 300, overlapChars: 60 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(360);
    // Overlap: the start of each chunk repeats words from the end of the previous one.
    const firstWords = chunks[1]!.content.split(' ').slice(0, 3).join(' ');
    expect(chunks[0]!.content).toContain(firstWords);
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i));
  });

  it('removes Markdown syntax and keeps headings as labels', () => {
    const md = '# Support Policy\n\n## Refunds\n\nRefunds take **7 days**. See the [refund form](https://x.test/form).\n\n- Gift cards: `no refund`\n- Software: _no refund_';
    expect(chunkPages([{ page: 1, text: md }])[0]!.content).toBe(
      'Support Policy: Refunds: Refunds take 7 days. See the refund form. Gift cards: no refund Software: no refund',
    );
  });

  it('leaves plain text alone', () => {
    expect(stripMarkdown('Use snake_case names and 2 * 3 = 6.')).toBe('Use snake_case names and 2 * 3 = 6.');
  });

  it('returns nothing for empty pages', () => {
    expect(chunkPages([{ page: 1, text: '   \n\n  ' }])).toEqual([]);
  });
});

describe('redactPii', () => {
  it('masks emails, phone numbers, PAN, Aadhaar and card numbers', () => {
    const out = redactPii(
      'Mail ravi@example.com or call +91 9876543210. PAN ABCDE1234F, Aadhaar 2345 6789 0123, card 4111 1111 1111 1111.',
    );
    expect(out).toBe('Mail [EMAIL] or call [PHONE]. PAN [PAN], Aadhaar [AADHAAR], card [CARD].');
  });

  it('leaves ordinary text and short numbers alone', () => {
    expect(redactPii('Order 1234 shipped on 12/05/2026')).toBe('Order 1234 shipped on 12/05/2026');
  });
});

describe('role permissions', () => {
  it('lets viewers read and ask, but not upload', () => {
    expect(can('viewer', 'chat:ask')).toBe(true);
    expect(can('viewer', 'documents:write')).toBe(false);
  });

  it('gives review and audit access to admins only', () => {
    expect(can('member', 'answers:review')).toBe(false);
    expect(can('admin', 'answers:review')).toBe(true);
    expect(can('owner', 'audit:read')).toBe(true);
  });
});

describe('scoreAnswer', () => {
  const chunk = (similarity: number): RetrievedChunk => ({
    chunkId: 'c',
    documentId: 'd',
    documentTitle: 'Doc',
    page: 1,
    content: 'text',
    score: 0.03,
    similarity,
  });

  it('auto-approves well-supported, cited answers', () => {
    expect(scoreAnswer('Refunds take 7 days [1].', [chunk(0.9)], 0.55)).toEqual({ confidence: 0.94, status: 'auto_approved' });
  });

  it('sends uncited answers to review', () => {
    expect(scoreAnswer('Refunds take 7 days.', [chunk(0.9)], 0.55)).toEqual({ confidence: 0, status: 'pending_review' });
  });

  it('does not send "not found" answers to review', () => {
    expect(scoreAnswer(NOT_FOUND_ANSWER, [], 0.55).status).toBe('auto_approved');
  });
});

describe('fakeEmbedding', () => {
  it('produces unit vectors where shared words mean higher similarity', () => {
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
    const refund = fakeEmbedding('refund policy for orders');
    expect(dot(refund, refund)).toBeCloseTo(1, 5);
    expect(dot(refund, fakeEmbedding('what is the refund policy'))).toBeGreaterThan(dot(refund, fakeEmbedding('office wifi password')));
  });
});

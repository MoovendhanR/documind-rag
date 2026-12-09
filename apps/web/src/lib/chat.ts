import type { AskInput, ChatEvent } from '@documind/shared';
import { authHeader, refreshSession } from './api';

/**
 * Streams /api/chat. EventSource can't send a POST body or an Authorization header,
 * so this reads the Server-Sent Events from fetch's body stream instead.
 */
export async function streamAnswer(input: AskInput, onEvent: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> {
  const send = () =>
    fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(input),
      signal,
    });

  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    onEvent({ type: 'error', message: body?.error?.message ?? 'Could not get an answer' });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const data = buffer
        .slice(0, end)
        .split('\n')
        .find((line) => line.startsWith('data: '));
      buffer = buffer.slice(end + 2);
      if (data) onEvent(JSON.parse(data.slice(6)) as ChatEvent);
    }
  }
}

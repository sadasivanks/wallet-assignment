/**
 * Framework-free spend logic (used by the React hook and by tests).
 *
 *  newSpend(): ALWAYS a fresh requestId. Refused while an earlier spend is unresolved.
 *  retry():    re-sends the EXACT stored requestId.
 */
import type { SpendAttempt, SpendResult } from './api';
import { newRequestId, type PendingSpend, type PendingStore } from './pendingStore';

export type SpendState =
  | { phase: 'idle' }
  | { phase: 'sending'; pending: PendingSpend; isRetry: boolean }
  | { phase: 'uncertain'; pending: PendingSpend }
  | { phase: 'confirmed'; requestId: string; result: Extract<SpendResult, { status: 'success' }>; recoveredByRetry: boolean }
  | { phase: 'insufficient'; requestId: string; recoveredByRetry: boolean }
  | { phase: 'error'; requestId: string; message: string };

export type Transport = (walletId: number, requestId: string) => Promise<SpendAttempt>;

export function initialState(store: PendingStore, walletId: number): SpendState {
  const p = store.load(walletId);
  return p ? { phase: 'uncertain', pending: p } : { phase: 'idle' };
}

async function send(
  store: PendingStore,
  transport: Transport,
  pending: PendingSpend,
  isRetry: boolean,
  onState: (s: SpendState) => void,
): Promise<SpendState> {
  const attempt = { ...pending, attempts: pending.attempts + 1 };
  store.save(attempt); // persisted BEFORE the request goes out
  onState({ phase: 'sending', pending: attempt, isRetry });

  const out = await transport(attempt.walletId, attempt.requestId);

  let next: SpendState;
  if (out.kind === 'uncertain') {
    const kept = { ...attempt, lastError: out.message };
    store.save(kept); // keep the same requestId for Retry
    next = { phase: 'uncertain', pending: kept };
  } else {
    store.clear(attempt.walletId);
    if (out.kind === 'rejected') next = { phase: 'error', requestId: attempt.requestId, message: out.message };
    else if (out.result.status === 'success')
      next = { phase: 'confirmed', requestId: attempt.requestId, result: out.result, recoveredByRetry: isRetry };
    else next = { phase: 'insufficient', requestId: attempt.requestId, recoveredByRetry: isRetry };
  }
  onState(next);
  return next;
}

export async function newSpend(store: PendingStore, transport: Transport, walletId: number, onState: (s: SpendState) => void = () => {}) {
  const existing = store.load(walletId);
  if (existing) {
    const s: SpendState = { phase: 'uncertain', pending: existing };
    onState(s);
    return s; // must resolve the earlier spend first (Retry)
  }
  const fresh: PendingSpend = { walletId, requestId: newRequestId(), createdAt: new Date().toISOString(), attempts: 0 };
  return send(store, transport, fresh, false, onState);
}

export async function retry(store: PendingStore, transport: Transport, walletId: number, onState: (s: SpendState) => void = () => {}) {
  const p = store.load(walletId);
  if (!p) return initialState(store, walletId);
  return send(store, transport, p, true, onState);
}

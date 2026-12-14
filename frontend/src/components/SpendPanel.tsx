import type { SpendState } from '../hooks/useSpend';

const short = (id: string) => id.slice(0, 8);

export function SpendPanel({ state, onSpend, onRetry, disabled }: {
  state: SpendState; onSpend: () => void; onRetry: () => void; disabled: boolean;
}) {
  const busy = state.phase === 'sending';
  const unresolved = state.phase === 'uncertain' || busy;

  return (
    <div className="card spend">
      <button className="primary" onClick={onSpend} disabled={disabled || unresolved}>
        Spend 1 credit
      </button>
      <p className="hint">Each click is a new spend with a new request ID.</p>

      <div aria-live="polite">
        {busy && (
          <div className="status pending">
            <span className="spinner" />
            {state.isRetry ? 'Retrying' : 'Sending'} request <code>{short(state.pending.requestId)}</code>
            {state.isRetry && ` (attempt ${state.pending.attempts})`}…
          </div>
        )}

        {state.phase === 'uncertain' && (
          <div className="status uncertain">
            <strong>Outcome unknown</strong>
            <p>{(state.pending.lastError ?? 'A previous spend never got an answer').replace(/\.?$/, '.')} It may or may not have gone through.</p>
            <p>Retry sends the <em>same</em> request <code>{short(state.pending.requestId)}</code>, so you can never be charged twice. A new spend stays locked until this one is resolved.</p>
            <button className="retry" onClick={onRetry}>Retry same request</button>
          </div>
        )}

        {state.phase === 'confirmed' && (
          <div className="status success">
            <strong>Confirmed</strong> — 1 credit spent, balance {state.result.balance}.
            {state.recoveredByRetry && <p>Recovered by retry: this is the original result, not a second charge.</p>}
            <p className="muted">Transaction <code>{short(state.result.transactionId)}</code> · request <code>{short(state.requestId)}</code></p>
          </div>
        )}

        {state.phase === 'insufficient' && (
          <div className="status insufficient">
            <strong>Insufficient credits</strong> — nothing was charged.
            {state.recoveredByRetry && <p>Recovered by retry: the original answer for this request.</p>}
          </div>
        )}

        {state.phase === 'error' && (
          <div className="status error">
            <strong>Request rejected</strong> — {state.message}. Nothing was charged.
          </div>
        )}
      </div>
    </div>
  );
}

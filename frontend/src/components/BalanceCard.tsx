import type { Wallet } from '../services/api';

export function BalanceCard({ wallet, loading, error, onRefresh }: {
  wallet: Wallet | null; loading: boolean; error: string | null; onRefresh: () => void;
}) {
  return (
    <div className="card balance">
      <div className="balance-head">
        <span className="muted">Current balance</span>
        <button className="link" onClick={onRefresh} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
      </div>
      {error ? (
        <p className="error-text">{error}</p>
      ) : (
        <>
          <div className="balance-value">{wallet ? wallet.balance : '—'}<span> credits</span></div>
          {wallet && <div className="muted">{wallet.transactionCount} successful spend{wallet.transactionCount === 1 ? '' : 's'}</div>}
        </>
      )}
    </div>
  );
}

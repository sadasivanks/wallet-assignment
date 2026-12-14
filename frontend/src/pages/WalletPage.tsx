import { useState } from 'react';
import type { ApiServerId } from '../services/api';
import { useWallet } from '../hooks/useWallet';
import { useSpend } from '../hooks/useSpend';
import { WalletSelector } from '../components/WalletSelector';
import { BalanceCard } from '../components/BalanceCard';
import { SpendPanel } from '../components/SpendPanel';
import { TransactionList } from '../components/TransactionList';

export function WalletPage() {
  const [walletId, setWalletId] = useState(1);
  const [server, setServer] = useState<ApiServerId>('api1');
  const [dropNext, setDropNext] = useState(false);
  const { wallet, loading, error, refresh } = useWallet(server, walletId);
  const { state, spend, retry } = useSpend(server, walletId, dropNext, refresh);

  return (
    <main className="page">
      <header>
        <h1>Wallet</h1>
        <p className="muted">Every wallet starts with 10 credits.</p>
      </header>
      <WalletSelector walletId={walletId} server={server} onWalletChange={setWalletId} onServerChange={setServer} />
      <div className="grid">
        <div className="col">
          <BalanceCard wallet={wallet} loading={loading} error={error} onRefresh={refresh} />
          <SpendPanel state={state} onSpend={spend} onRetry={retry} disabled={!wallet} />
          <details className="card tools">
            <summary>Test tools</summary>
            <label>
              <input type="checkbox" checked={dropNext} onChange={(e) => setDropNext(e.target.checked)} />
              Lose the HTTP response after the server commits
            </label>
            <p className="muted small">Needs FAILURE_INJECTION=true on the API. Untick before pressing Retry.</p>
          </details>
        </div>
        <TransactionList transactions={wallet?.transactions ?? []} />
      </div>
    </main>
  );
}

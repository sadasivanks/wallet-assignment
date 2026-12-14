import type { Transaction } from '../services/api';

export function TransactionList({ transactions }: { transactions: Transaction[] }) {
  return (
    <div className="card">
      <h2>Transaction history</h2>
      {transactions.length === 0 ? (
        <p className="muted">No spends yet.</p>
      ) : (
        <ul className="tx-list">
          {[...transactions].reverse().map((t) => (
            <li key={t.transactionId}>
              <div>
                <span className="amount">{t.amount}</span>
                <span className="badge">Confirmed</span>
              </div>
              <div className="muted small">
                {t.createdAt} · tx <code>{t.transactionId.slice(0, 8)}</code> · req <code>{t.requestId.slice(0, 8)}</code>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

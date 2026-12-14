import { API_SERVERS, type ApiServerId } from '../services/api';

interface Props {
  walletId: number;
  server: ApiServerId;
  onWalletChange: (id: number) => void;
  onServerChange: (s: ApiServerId) => void;
}

export function WalletSelector({ walletId, server, onWalletChange, onServerChange }: Props) {
  return (
    <div className="selector card">
      <label>
        Wallet
        <select value={walletId} onChange={(e) => onWalletChange(Number(e.target.value))}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((id) => (
            <option key={id} value={id}>Wallet #{id}</option>
          ))}
        </select>
      </label>
      <label>
        Send requests to
        <select value={server} onChange={(e) => onServerChange(e.target.value as ApiServerId)}>
          {API_SERVERS.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

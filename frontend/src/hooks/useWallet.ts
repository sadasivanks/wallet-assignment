import { useCallback, useEffect, useState } from 'react';
import { fetchWallet, type ApiServerId, type Wallet } from '../services/api';

export function useWallet(server: ApiServerId, walletId: number) {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setWallet(await fetchWallet(server, walletId));
      setError(null);
    } catch (e: any) {
      setError(e?.response?.data?.message ?? 'Could not load wallet');
      setWallet(null);
    } finally {
      setLoading(false);
    }
  }, [server, walletId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { wallet, loading, error, refresh };
}

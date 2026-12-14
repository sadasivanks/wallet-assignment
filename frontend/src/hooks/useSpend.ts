import { useCallback, useEffect, useMemo, useState } from 'react';
import { baseUrl, sendSpend, type ApiServerId } from '../services/api';
import { createPendingStore } from '../services/pendingStore';
import * as flow from '../services/spendFlow';

export type { SpendState } from '../services/spendFlow';

const store = createPendingStore(window.localStorage);

export function useSpend(server: ApiServerId, walletId: number, dropNextResponse: boolean, onSettled: () => void) {
  const [state, setState] = useState<flow.SpendState>(() => flow.initialState(store, walletId));

  // On wallet change / page load, pick up a spend whose outcome we never learned.
  useEffect(() => setState(flow.initialState(store, walletId)), [walletId]);

  const transport = useMemo<flow.Transport>(
    () => (w, id) => sendSpend(baseUrl(server), w, id, { dropResponseAfterCommit: dropNextResponse }),
    [server, dropNextResponse],
  );

  const run = useCallback(
    async (fn: typeof flow.newSpend) => {
      const final = await fn(store, transport, walletId, setState);
      if (final.phase !== 'uncertain') onSettled();
    },
    [transport, walletId, onSettled],
  );

  return {
    state,
    spend: useCallback(() => run(flow.newSpend), [run]),
    retry: useCallback(() => run(flow.retry), [run]),
  };
}

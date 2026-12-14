/**
 * The pending spend for a wallet is written to storage BEFORE the request is sent.
 * If the tab closes, the network drops or the request times out, the same
 * requestId is still there and Retry reuses it. It is removed only once the
 * server has given a definite answer.
 */
export interface PendingSpend {
  walletId: number;
  requestId: string;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const pendingKey = (walletId: number) => `wallet:${walletId}:pendingSpend`;

export function newRequestId(): string {
  return crypto.randomUUID();
}

export function createPendingStore(storage: KeyValueStorage) {
  return {
    load(walletId: number): PendingSpend | null {
      try {
        const raw = storage.getItem(pendingKey(walletId));
        return raw ? (JSON.parse(raw) as PendingSpend) : null;
      } catch {
        return null;
      }
    },
    save(p: PendingSpend) {
      try {
        storage.setItem(pendingKey(p.walletId), JSON.stringify(p));
      } catch {
        /* storage unavailable: the request still works but cannot survive a reload */
      }
    },
    clear(walletId: number) {
      try {
        storage.removeItem(pendingKey(walletId));
      } catch {
        /* ignore */
      }
    },
  };
}
export type PendingStore = ReturnType<typeof createPendingStore>;

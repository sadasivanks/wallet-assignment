import axios, { AxiosError } from 'axios';

const env = (import.meta as any).env ?? {};

export const API_SERVERS = [
  { id: 'api1', label: 'API 1 (:3001)', url: env.VITE_API1_URL ?? 'http://localhost:3001' },
  { id: 'api2', label: 'API 2 (:3002)', url: env.VITE_API2_URL ?? 'http://localhost:3002' },
] as const;
export type ApiServerId = (typeof API_SERVERS)[number]['id'];

export const SPEND_TIMEOUT_MS = Number(env.VITE_SPEND_TIMEOUT_MS ?? 8000);

export interface Transaction {
  transactionId: string;
  requestId: string;
  amount: number;
  createdAt: string;
}
export interface Wallet {
  walletId: number;
  balance: number;
  transactionCount: number;
  transactions: Transaction[];
}
export type SpendResult =
  | { status: 'success'; transactionId: string; balance: number }
  | { status: 'insufficient_credits' };

/**
 * Outcome of one spend attempt, as the UI needs it:
 *  - result:    server answered with a stored outcome (success / insufficient)
 *  - rejected:  server answered 4xx -> request was definitely NOT applied
 *  - uncertain: timeout, network loss or 5xx -> it MAY have committed; retry with the same requestId
 */
export type SpendAttempt =
  | { kind: 'result'; result: SpendResult }
  | { kind: 'rejected'; message: string }
  | { kind: 'uncertain'; message: string };

export function baseUrl(server: ApiServerId) {
  return API_SERVERS.find((s) => s.id === server)!.url;
}

export async function fetchWallet(server: ApiServerId, walletId: number): Promise<Wallet> {
  const res = await axios.get<Wallet>(`${baseUrl(server)}/wallets/${walletId}`, { timeout: 8000 });
  return res.data;
}

export interface SendOptions {
  timeoutMs?: number;
  /** Test tool: ask the server (FAILURE_INJECTION=true) to commit, then drop the response. */
  dropResponseAfterCommit?: boolean;
}

/** One HTTP attempt. Never retries by itself: retrying is the user's explicit choice. */
export async function sendSpend(url: string, walletId: number, requestId: string, opts: SendOptions = {}): Promise<SpendAttempt> {
  const timeoutMs = opts.timeoutMs ?? SPEND_TIMEOUT_MS;
  try {
    const res = await axios.post<SpendResult>(
      `${url}/wallets/${walletId}/spend`,
      { requestId },
      {
        timeout: timeoutMs,
        headers: opts.dropResponseAfterCommit ? { 'x-drop-response-after-commit': 'true' } : undefined,
      },
    );
    return { kind: 'result', result: res.data };
  } catch (e) {
    const err = e as AxiosError<{ message?: string }>;
    const status = err.response?.status;
    if (status && status >= 400 && status < 500) {
      return { kind: 'rejected', message: err.response?.data?.message ?? `Request rejected (${status})` };
    }
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
      return { kind: 'uncertain', message: `No response within ${timeoutMs / 1000}s` };
    }
    if (status) return { kind: 'uncertain', message: `Server error (${status})` };
    return { kind: 'uncertain', message: 'Network error: the response was lost' };
  }
}

// source-accounts.ts — @lib/browse-accounts.js as the pages use it (Settings' lines, Browse's Sign in): its calls,
// typed, and what a page does once a sign-in window has closed or a source was signed out: whatever the page read of
// that source is read again (what the source lets the person read may have changed).
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { accounts as sourceAccounts } from '@lib/browse-accounts.js';
import { sourceCheck } from '@lib/platform.js';

export type Account = { name: string };
export type AccountLine = { id: string; name: string; account: Account | null };
export const accounts = sourceAccounts as unknown as {
  offered: boolean;
  list(): Promise<AccountLine[]>;
  refresh(): Promise<void>;
  signIn(id: string): Promise<Account | null>;
  signOut(id: string): Promise<void>;
  watch(cb: () => void): () => void;
};

// Shows a page of a source's site for the person to pass what it asks of them (platform.js sourceCheck), or null.
export const passCheck = sourceCheck as unknown as ((id: string, page: string) => Promise<void>) | null;

// Drops what was read of source `id` (the Browse page's answers: ./routes/browse/data.ts keys them by source).
export function useSignedChange() {
  const client = useQueryClient();
  return useCallback((id: string) => {
    client.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'browse' && q.queryKey.includes(id) }).catch(() => {});
  }, [client]);
}

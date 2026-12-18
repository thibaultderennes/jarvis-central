// The login lockout: at most MAX_FAILS failed attempts per IP per WINDOW_MIN minutes.
// The attempt is written first, as a failure, and the other failures are counted after: requests sent in parallel
// each see the others' rows, so they can't all slip under the limit on the same count (audit H4.5). A correct
// password and code turn the row into a success; a refused (locked out) attempt is removed again, so being locked
// out doesn't extend the lockout and adds no rows.
export const WINDOW_MIN = 15, MAX_FAILS = 5;

export type AttemptStore = {
  /** Record an attempt from this IP as failed; returns its id. */
  open(ip: string): Promise<string>;
  /** Failed attempts from this IP in the window, not counting `id`. */
  otherFails(ip: string, id: string, windowMin: number): Promise<number>;
  drop(id: string): Promise<void>;
  markOk(id: string): Promise<void>;
};

/** Reserve one attempt. `locked` = refuse with 429 without checking the password. */
export async function reserveAttempt(store: AttemptStore, ip: string): Promise<{ id: string; locked: boolean }> {
  const id = await store.open(ip);
  const n = await store.otherFails(ip, id, WINDOW_MIN);
  if (n < MAX_FAILS) return { id, locked: false };
  await store.drop(id).catch(() => {}); // left behind it only counts as one more failure
  return { id, locked: true };
}

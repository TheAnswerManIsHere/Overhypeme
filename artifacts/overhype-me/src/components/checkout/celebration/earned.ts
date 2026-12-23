/**
 * @purpose Which purchases this browser may still celebrate, and whose turn it is (docs/plans/PLAN_PURCHASE_CELEBRATION.md): the browser that starts a new purchase remembers its fresh attempt, a verified return spends it once, and spending it and taking the account's next turn are one IndexedDB transaction. It grants nothing. A browser that keeps nothing celebrates nothing.
 * @subsystem membership
 */
import { newAttemptId, type PurchaseKind } from "../checkoutFlow";

const DB = "overhype-celebrations";
const ATTEMPTS = "attempts";
const TURNS = "turns";
/** An attempt never paid is forgotten after this; that can cost a celebration, never repeat one. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

interface Attempt { id: string; at: number; userId: string | null; sessionId: string | null }
interface Turns { userId: string; seed: number; membership: number; pack: number }
/** The account's place in the deal: its own shuffle, and how many of this kind it has been shown. */
export interface Turn { seed: number; ordinal: number }

function asked<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}

export async function openEarned(): Promise<IDBDatabase> {
  const opening = indexedDB.open(DB, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore(ATTEMPTS, { keyPath: "id" });
    opening.result.createObjectStore(TURNS, { keyPath: "userId" });
  };
  return asked(opening);
}

/** Runs `work` in one transaction; its answer counts only once the browser has stored it. */
async function within<T>(db: IDBDatabase, stores: string[], work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const tx = db.transaction(stores, "readwrite");
  const stored = new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = () => no(tx.error); });
  stored.catch(() => { /* reported by the await below */ });
  const answer = await work(tx);
  await stored;
  return answer;
}

async function quietly(work: (db: IDBDatabase) => Promise<void>): Promise<void> {
  let db: IDBDatabase | null = null;
  try { db = await openEarned(); await work(db); } catch { /* not remembered: that purchase gets the short message */ } finally { db?.close(); }
}

/** A new purchase begins here. Called only where a fresh attempt id is made, never where one is opened again. */
export function rememberPurchase(attemptId: string): Promise<void> {
  return quietly((db) => within(db, [ATTEMPTS], async (tx) => {
    const store = tx.objectStore(ATTEMPTS);
    for (const a of await asked(store.getAll() as IDBRequest<Attempt[]>)) if (Date.now() - a.at > KEEP_MS) store.delete(a.id);
    store.put({ id: attemptId, at: Date.now(), userId: null, sessionId: null } satisfies Attempt);
  }));
}

/** A fresh attempt id for a new purchase, remembered. */
export function freshPurchase(): string {
  const id = newAttemptId();
  void rememberPurchase(id);
  return id;
}

/** The form opened: a remembered attempt now belongs to this account and session. One not remembered, or spent, stays so. */
export function tiePurchase(attemptId: string, userId: string, sessionId: string): Promise<void> {
  return quietly((db) => within(db, [ATTEMPTS], async (tx) => {
    const store = tx.objectStore(ATTEMPTS), a = await asked(store.get(attemptId) as IDBRequest<Attempt | undefined>);
    if (a && a.userId === null) store.put({ ...a, userId, sessionId });
  }));
}

const isMine = (a: Attempt | undefined, userId: string, sessionId: string): boolean =>
  !!a && (a.userId === null || a.userId === userId) && (a.sessionId === null || a.sessionId === sessionId);

/** Spend the purchase and take the next turn, together. Null: nothing here to celebrate, or another tab was first. */
export function spendPurchase(db: IDBDatabase, p: { attemptId: string; userId: string; sessionId: string; kind: PurchaseKind }): Promise<Turn | null> {
  return within(db, [ATTEMPTS, TURNS], async (tx) => {
    const attempts = tx.objectStore(ATTEMPTS), turns = tx.objectStore(TURNS);
    if (!isMine(await asked(attempts.get(p.attemptId) as IDBRequest<Attempt | undefined>), p.userId, p.sessionId)) return null;
    attempts.delete(p.attemptId);
    const had = await asked(turns.get(p.userId) as IDBRequest<Turns | undefined>)
      ?? { userId: p.userId, seed: Math.floor(Math.random() * 2 ** 31), membership: 0, pack: 0 };
    turns.put({ ...had, [p.kind]: had[p.kind] + 1 });
    // Two orders, so a member does not meet the same five the same way round for both.
    return { seed: p.kind === "pack" ? had.seed + 1 : had.seed, ordinal: had[p.kind] };
  });
}

/** The purchase was answered with the short message: it is not kept for a surprise later. No turn is taken. */
export function retirePurchase(attemptId: string): Promise<void> {
  return quietly((db) => within(db, [ATTEMPTS], async (tx) => { tx.objectStore(ATTEMPTS).delete(attemptId); }));
}

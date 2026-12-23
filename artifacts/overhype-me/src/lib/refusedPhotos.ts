/**
 * @purpose A photo the daily upload limit refused, kept on this device for a day with its framing (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3), so it can be tried again after the upgrade without being chosen again: per account and per form it was for. Never sent anywhere by being kept. Signing out removes every one.
 * @subsystem studio
 */
import { keepingStopped } from "@/lib/keeping";
import type { CropView } from "@/lib/photo-crop";

const DB = "overhype-photos";
const STORE = "refused";
const KEEP_MS = 24 * 60 * 60 * 1000;

export interface RefusedPhoto { file: File; framing: CropView | null }
interface Kept { key: string; at: number; blob: Blob; name: string; type: string; framing: CropView | null }

const keyOf = (userId: string, form: string) => `${userId}.${form}`;

function asked<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}

/** One transaction, on a connection of its own, over once its writes are stored. */
async function within<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const opening = indexedDB.open(DB, 1);
  opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE, { keyPath: "key" }); };
  const db = await asked(opening);
  try {
    const tx = db.transaction(STORE, mode);
    const stored = new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => no(tx.error); });
    const answer = await work(tx.objectStore(STORE));
    await stored;
    return answer;
  } finally {
    db.close();
  }
}

/** False when this device would not hold it. */
export async function keepRefusedPhoto(userId: string, form: string, photo: RefusedPhoto): Promise<boolean> {
  try {
    const { file, framing } = photo;
    const kept: Kept = { key: keyOf(userId, form), at: Date.now(), blob: file, name: file.name, type: file.type, framing };
    await within("readwrite", async (s) => { if (!keepingStopped()) await asked(s.put(kept)); });
    return true;
  } catch {
    return false;
  }
}

/** The photo waiting for this form, if there is one. Whatever has lapsed goes, whoever's it was. */
export async function readRefusedPhoto(userId: string, form: string): Promise<RefusedPhoto | null> {
  try {
    return await within("readwrite", async (s) => {
      const all = await asked(s.getAll() as IDBRequest<Kept[]>);
      const live = all.filter((k) => Date.now() - k.at < KEEP_MS || (s.delete(k.key), false));
      const mine = live.find((k) => k.key === keyOf(userId, form));
      return mine ? { file: new File([mine.blob], mine.name, { type: mine.type }), framing: mine.framing } : null;
    });
  } catch {
    return null;
  }
}

export async function forgetRefusedPhoto(userId: string, form: string): Promise<void> {
  try { await within("readwrite", (s) => asked(s.delete(keyOf(userId, form)))); } catch { /* it lapses */ }
}

/** Part of forgetting this browser. */
export async function clearRefusedPhotos(): Promise<void> {
  try { await within("readwrite", (s) => asked(s.clear())); } catch { /* there were none, or they lapse */ }
}

/**
 * @purpose A photo the daily upload limit refused, kept on this device for a day with its framing (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3), so it can be tried again after the upgrade without being chosen again: per account, per form it was for and per tab, so that one tab's never replaces or removes another's; a tab with none of its own is offered the newest. Never sent anywhere by being kept. Signing out removes every one.
 * @subsystem studio
 */
import { keepingStopped } from "@/lib/keeping";
import type { CropView } from "@/lib/photo-crop";
import { thisTab } from "@/lib/writing";

const DB = "overhype-photos";
const STORE = "refused";
const KEEP_MS = 24 * 60 * 60 * 1000;

export interface RefusedPhoto { file: File; framing: CropView | null }
/** Without a blob: this tab is done with that form's photo, whichever tab it came from. */
interface Kept { key: string; at: number; blob: Blob | null; name: string; type: string; framing: CropView | null }

const formOf = (userId: string, form: string) => `${userId}.${form}~`;
const keyOf = (userId: string, form: string) => formOf(userId, form) + thisTab();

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
      const mine = live.find((k) => k.key === keyOf(userId, form))
        ?? live.filter((k) => k.blob && k.key.startsWith(formOf(userId, form))).sort((a, b) => b.at - a.at)[0];
      return mine?.blob ? { file: new File([mine.blob], mine.name, { type: mine.type }), framing: mine.framing } : null;
    });
  } catch {
    return null;
  }
}

/** This tab is done with it. Another tab's stays its own. */
export async function forgetRefusedPhoto(userId: string, form: string): Promise<void> {
  const done = (): Kept => ({ key: keyOf(userId, form), at: Date.now(), blob: null, name: "", type: "", framing: null });
  try { await within("readwrite", async (s) => { if (!keepingStopped()) await asked(s.put(done())); }); } catch { /* it lapses */ }
}

/** Part of forgetting this browser. */
export async function clearRefusedPhotos(): Promise<void> {
  try { await within("readwrite", (s) => asked(s.clear())); } catch { /* there were none, or they lapse */ }
}

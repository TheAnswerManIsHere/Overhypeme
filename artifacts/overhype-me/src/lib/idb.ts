/**
 * @purpose The two promises every IndexedDB use here needs: a request's answer, and a transaction's writes really being stored.
 * @subsystem frontend-shell
 */
export function asked<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}

/** Runs `work` in the transaction; its answer counts only once the browser has stored what it wrote. */
export async function stored<T>(tx: IDBTransaction, work: Promise<T>): Promise<T> {
  const done = new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => no(tx.error); });
  done.catch(() => { /* reported by the await below, unless `work` failed first */ });
  const answer = await work;
  await done;
  return answer;
}

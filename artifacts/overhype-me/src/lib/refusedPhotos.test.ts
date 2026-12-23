// A refused photo is its own tab's (docs/plans/PLAN_UPGRADE_RETURN.md, PI-2): two tabs' photos never replace or remove each other, and a tab with none is offered the newest.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetRefusedPhoto, keepRefusedPhoto, readRefusedPhoto } from "./refusedPhotos";

/** As much of IndexedDB as the store uses, kept in memory. */
function memoryDb() {
  const rows = new Map<string, { key: string }>();
  const ask = <T,>(run: () => T) => { const r = { result: undefined as T, onsuccess: null as null | (() => void), onupgradeneeded: null as null | (() => void) }; queueMicrotask(() => { r.result = run(); r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; };
  const store = { put: (row: { key: string }) => ask(() => { rows.set(row.key, row); }), delete: (k: string) => ask(() => { rows.delete(k); }), getAll: () => ask(() => [...rows.values()]) };
  const db = { createObjectStore: () => store, close: () => undefined, transaction: () => { const tx = { objectStore: () => store, oncomplete: null as null | (() => void) }; setTimeout(() => tx.oncomplete?.(), 0); return tx; } };
  return { open: () => ask(() => db) };
}
const photo = (name: string, zoom: number) => ({ file: new File([name], name, { type: "image/png" }), framing: { zoom } as never });
const tabs: Record<string, Record<string, string>> = {};
function inTab(name: string) { sessionStorage.clear(); for (const [k, v] of Object.entries(tabs[name] ??= { "overhype.writing.tab": name })) sessionStorage.setItem(k, v); }
const waiting = async () => { const p = await readRefusedPhoto("u", "friend.1"); return p && [p.file.name, p.framing]; };

beforeEach(() => { vi.stubGlobal("indexedDB", memoryDb()); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); sessionStorage.clear(); });

it("two tabs each get their own photo and framing back, and one finishing leaves the other's", async () => {
  inTab("one"); await keepRefusedPhoto("u", "friend.1", photo("ann.png", 1));
  inTab("two"); await keepRefusedPhoto("u", "friend.1", photo("bob.png", 2));
  expect(await waiting()).toEqual(["bob.png", { zoom: 2 }]);
  inTab("one"); expect(await waiting()).toEqual(["ann.png", { zoom: 1 }]);
  await forgetRefusedPhoto("u", "friend.1");
  expect(await waiting(), "done with, and not offered the other's instead").toBeNull();
  inTab("two"); expect(await waiting()).toEqual(["bob.png", { zoom: 2 }]);
});

it("a tab a purchase finished in is offered the one waiting; using it there leaves it to its own tab", async () => {
  inTab("one"); await keepRefusedPhoto("u", "friend.1", photo("ann.png", 1));
  inTab("two"); expect(await waiting()).toEqual(["ann.png", { zoom: 1 }]);
  await forgetRefusedPhoto("u", "friend.1");
  expect(await waiting()).toBeNull();
  expect(await readRefusedPhoto("other", "friend.1")).toBeNull();
  inTab("one"); expect(await waiting()).toEqual(["ann.png", { zoom: 1 }]);
});

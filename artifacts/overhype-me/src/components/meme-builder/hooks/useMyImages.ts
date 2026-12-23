import { useEffect, useRef, useState } from "react";

export interface MyImageRow {
  objectPath: string;
  width: number;
  height: number;
  isLowRes: boolean;
  fileSizeBytes: number;
  createdAt: string;
  /** Always null here: the hook lists raw uploads only. */
  transform: string | null;
  sourceObjectPath: string | null;
  factId: number | null;
  transformParamsHash: string | null;
  /** True when this upload is the user's current profile photo. Task #507. */
  isProfile: boolean;
  /** The photo's stored check, as the listing sends it (walk item W13). */
  subjectCheck?: { state: string; subject?: string };
}

interface UploadsResponse {
  uploads: MyImageRow[];
  uploadCount: number;
  maxUploads: number;
  displayLimit: number;
  nextCursor?: string | null;
}

interface FetchState {
  rows: MyImageRow[];
  uploadCount: number;
  maxUploads: number;
  isLoading: boolean;
  isError: boolean;
  /** The server pages uploads; these fetch the rest (#875, R6). */
  nextCursor: string | null;
  loadingMore: boolean;
  /** The last later page did not load; what was shown stays, and loadMore tries it again. */
  moreFailed: boolean;
}

export interface MyImagesResult extends FetchState {
  hasMore: boolean;
  loadMore: () => void;
}

const EMPTY: FetchState = { rows: [], uploadCount: 0, maxUploads: 0, isLoading: true, isError: false, nextCursor: null, loadingMore: false, moreFailed: false };
const URL_BASE = "/api/users/me/uploads?transform=raw";

/**
 * Lists the current user's raw uploads from GET /api/users/me/uploads (its
 * default filter). The AI-styling filters went with PuLID (launch Phase 4,
 * removal 3).
 */
export function useMyImages(opts: {
  enabled: boolean;
  reloadKey?: number;
}): MyImagesResult {
  const { enabled, reloadKey } = opts;
  const [state, setState] = useState<FetchState>(EMPTY);
  /**
   * The list's lifecycle: every reset (disabled, reloaded, unmounted) starts a
   * new one, and a "load more" answer from an earlier lifecycle is dropped, so
   * an old page can never land on a fresh list (#875 R6, Codex 4662294957).
   */
  const generation = useRef(0);

  useEffect(() => {
    generation.current += 1;
    if (!enabled) {
      setState({ ...EMPTY, isLoading: false });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, isLoading: true, isError: false }));

    fetch(URL_BASE, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as UploadsResponse;
        if (cancelled) return;
        setState({
          rows: data.uploads,
          uploadCount: data.uploadCount,
          maxUploads: data.maxUploads,
          isLoading: false,
          isError: false,
          nextCursor: data.nextCursor ?? null,
          loadingMore: false,
          moreFailed: false,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setState({ ...EMPTY, isLoading: false, isError: true });
      });

    return () => {
      cancelled = true;
      generation.current += 1;
    };
  }, [enabled, reloadKey]);

  const loadMore = () => {
    const cursor = state.nextCursor;
    if (!cursor || state.loadingMore) return;
    const mine = generation.current;
    const current = () => generation.current === mine;
    setState((prev) => ({ ...prev, loadingMore: true, moreFailed: false }));
    fetch(`${URL_BASE}&cursor=${encodeURIComponent(cursor)}`, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as UploadsResponse;
        if (!current()) return;
        setState((prev) => ({
          ...prev,
          rows: [...prev.rows, ...data.uploads.filter((u) => !prev.rows.some((r) => r.objectPath === u.objectPath))],
          nextCursor: data.nextCursor ?? null,
          loadingMore: false,
        }));
      })
      .catch(() => { if (current()) setState((prev) => ({ ...prev, loadingMore: false, moreFailed: true })); });
  };

  return { ...state, hasMore: !!state.nextCursor, loadMore };
}

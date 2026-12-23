/**
 * @purpose Reading on through a paged photo list whose pages can be left out whole (walk item W13): both photo pickers show only photos that can be used, so this loads page after page until enough are listed, the list ends or a read fails. A failed read waits for a press, so it never asks in a loop.
 * @subsystem accounts-auth
 */
import { useEffect, useState } from "react";

export interface ReadOnList {
  /** How many of the photos read so far count toward what is wanted. */
  listed: number;
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  loadMore: () => unknown;
  /** Off while the list is not shown or its first page is not in. */
  enabled?: boolean;
}

/** `readingOn`: more is being read by itself. `showMore`: the member's press, which asks for one more than is listed. */
export function useReadOn({ listed, hasMore, loadingMore, moreFailed, loadMore, enabled = true }: ReadOnList): { readingOn: boolean; showMore: () => void } {
  const [wanted, setWanted] = useState(1);
  const readingOn = enabled && hasMore && !moreFailed && listed < wanted;
  useEffect(() => {
    if (readingOn && !loadingMore) loadMore();
  }, [readingOn, loadingMore, loadMore]);
  const showMore = () => {
    setWanted(listed + 1);
    loadMore();
  };
  return { readingOn, showMore };
}

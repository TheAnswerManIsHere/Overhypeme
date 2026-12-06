import { useQueryClient } from "@tanstack/react-query";
import {
  useAddComment,
  useDeleteOwnComment,
  useRecordSearch,
  getListFactsQueryKey,
  getGetFactQueryKey,
  getListCommentsQueryKey,
  getGetMyProfileQueryKey
} from "@workspace/api-client-react";
import { searchKeys } from "@/lib/searchApi";

export function useAppMutations() {
  const queryClient = useQueryClient();

  // Every view a comment change shows up in: the fact's comment list, the
  // fact itself, and every fact list whose cards show its comment count
  // (the Facts page, Search) — posting and deleting both come through here.
  const refreshFactComments = (factId: number) => {
    queryClient.invalidateQueries({ queryKey: getListCommentsQueryKey(factId) });
    queryClient.invalidateQueries({ queryKey: getGetFactQueryKey(factId) });
    queryClient.invalidateQueries({ queryKey: getListFactsQueryKey() });
    queryClient.invalidateQueries({ queryKey: searchKeys.all });
  };

  const addCommentMutation = useAddComment({
    mutation: { onSuccess: (_, variables) => refreshFactComments(variables.factId) }
  });

  // A member deletes their own comment. The call names only the comment, so
  // the caller refreshes its fact (`refreshFactComments`).
  const deleteCommentMutation = useDeleteOwnComment();

  const recordSearchMutation = useRecordSearch({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
      }
    }
  });

  return {
    addComment: addCommentMutation,
    deleteComment: deleteCommentMutation,
    refreshFactComments,
    recordSearch: recordSearchMutation
  };
}

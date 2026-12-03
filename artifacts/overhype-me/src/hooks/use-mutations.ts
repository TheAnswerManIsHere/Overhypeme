import { useQueryClient } from "@tanstack/react-query";
import {
  useRateFact,
  useAddComment,
  useDeleteOwnComment,
  useRecordSearch,
  getListFactsQueryKey,
  getGetFactQueryKey,
  getListCommentsQueryKey,
  getGetMyProfileQueryKey
} from "@workspace/api-client-react";

export function useAppMutations() {
  const queryClient = useQueryClient();

  const rateFactMutation = useRateFact({
    mutation: {
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({ queryKey: getListFactsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetFactQueryKey(variables.factId) });
        queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
      }
    }
  });

  const addCommentMutation = useAddComment({
    mutation: {
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({ queryKey: getListCommentsQueryKey(variables.factId) });
        queryClient.invalidateQueries({ queryKey: getGetFactQueryKey(variables.factId) });
      }
    }
  });

  // A member deletes their own comment. The call names only the comment, so
  // the caller refreshes its fact's list and count (`refreshFactComments`).
  const deleteCommentMutation = useDeleteOwnComment();
  const refreshFactComments = (factId: number) => {
    queryClient.invalidateQueries({ queryKey: getListCommentsQueryKey(factId) });
    queryClient.invalidateQueries({ queryKey: getGetFactQueryKey(factId) });
  };

  const recordSearchMutation = useRecordSearch({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
      }
    }
  });

  return {
    rateFact: rateFactMutation,
    addComment: addCommentMutation,
    deleteComment: deleteCommentMutation,
    refreshFactComments,
    recordSearch: recordSearchMutation
  };
}

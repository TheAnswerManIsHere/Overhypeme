/**
 * @purpose The query key of the Library's Liked list (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §2), shared by the list and by reaction sync, so a reaction that adds or removes a liked fact refreshes the list under every filter.
 * @subsystem public-site
 */
export const LIKED_LIST_KEY = "my-liked";

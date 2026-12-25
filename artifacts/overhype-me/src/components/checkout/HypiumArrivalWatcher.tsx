/**
 * @purpose While a new membership's Hypium is on its way, asks until that purchase's own grant has arrived, then reads the balance and the AI Image page's cost again, so the page becomes ready by itself wherever the member is.
 * @subsystem membership
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CREDITS_REFRESH_MS, MY_CREDITS_QUERY_KEY } from "@/components/account/creditsQuery";
import { pictureKeys } from "@/components/ai-picture/pictureApi";
import { hypiumArrived, nextCheckMs, readArrival, useHypiumArriving } from "@/lib/hypiumArrival";

export function HypiumArrivalWatcher() {
  const arrival = useHypiumArriving();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!arrival) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => { timer = setTimeout(() => void check(), nextCheckMs(Date.now() - arrival.since, CREDITS_REFRESH_MS)); };
    const check = async () => {
      const answer = await readArrival(arrival.priceId, arrival.attemptId);
      if (!live) return;
      if (answer !== "arrived") { wait(); return; }
      // The new cost is read before the page stops saying it is on its way, so it never offers to sell in between.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: MY_CREDITS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: pictureKeys.everyOptions }),
      ]);
      if (live) hypiumArrived();
    };
    if (arrival.askNow) void check(); else wait();
    return () => { live = false; clearTimeout(timer); };
  }, [arrival, queryClient]);
  return null;
}

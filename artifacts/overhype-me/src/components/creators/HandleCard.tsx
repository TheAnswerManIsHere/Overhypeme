/**
 * @purpose The profile page's handle card (launch Phase 6, increment 5): the member's handle, a link to their public page, and the field to change it, with the changes left in the 14-day window and the date the next one frees up; the old handle redirects and is held 30 days.
 * @subsystem accounts-auth
 */
import { useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AtSign } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useToast } from "@/hooks/use-toast";
import { HandleField, useHandleStatus } from "./HandleField";
import { creatorHref } from "./CreatorName";
import { useWriting } from "@/hooks/use-writing";
import { useReportUnsaved } from "@/lib/unsavedChanges";
import { HANDLE_CHANGE_FAILED, changeMyHandle, creatorKeys, fetchMyHandle } from "./creatorApi";
import { ProfileCard } from "@/components/profile/ProfileGroup";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { failureCopy } from "@/lib/failure-copy";

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long" });
}

export function HandleCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const mine = useQuery({ queryKey: creatorKeys.myHandle, queryFn: fetchMyHandle });
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // What the change in flight sent: while it runs, typing that differs from it
  // is newer and unsaved, even if it matches the current handle (PR #1584 round 4).
  const [sentHandle, setSentHandle] = useState<string | null>(null);
  const current = mine.data?.handle ?? null;
  const typed = value ?? current ?? "";
  const status = useHandleStatus(typed, current, value !== null);
  // The handle is its own save unit on Profile (plan PLAN_PROFILE_REDESIGN.md).
  useReportUnsaved("your handle", value !== null && (sentHandle !== null ? value !== sentHandle : value !== current), true);
  // Typing comes back after Pricing (PLAN_UPGRADE_RETURN.md), the handle put back while a change to it runs included.
  useWriting<string | null>({ form: "profile.handle", value, ready: current !== null, isEmpty: (v) => v === null || (v === current && sentHandle === null), onRestore: setValue });
  if (!mine.data || !current) return null;
  const { changesLeft, nextChangeAt } = mine.data;

  const save = async () => {
    // Typing after Change handle was pressed is newer than this request, and stays.
    const sent = typed;
    setSaving(true);
    setSentHandle(sent);
    try {
      const next = await changeMyHandle(sent);
      queryClient.setQueryData(creatorKeys.myHandle, next);
      setValue((v) => (v === sent ? null : v));
      toast({ title: `Your handle is now @${next.handle}`, description: `Links to @${current} keep working for 30 days.` });
    } catch (err) {
      // Nothing changed, so the handle typed back is the handle: nothing is unsaved.
      setValue((v) => (v === current ? null : v));
      toast({ title: failureCopy(err, HANDLE_CHANGE_FAILED), variant: "destructive" });
    } finally {
      setSaving(false);
      setSentHandle(null);
    }
  };

  return (
    <ProfileCard title="Your handle" icon={<AtSign className="w-5 h-5 text-primary" />} testId="profile-handle">
      <p className="text-sm text-muted-foreground mb-3">
        Your public page is <Link href={creatorHref(current)} className="underline text-foreground" data-testid="profile-public-page">overhype.me/@{current}</Link>. It shows what you've made public.
      </p>
      {changesLeft > 0 ? (
        <div className="max-w-md space-y-3">
          <HandleField id="profile-handle-field" value={typed} onChange={setValue} status={status} />
          <p className="text-xs text-muted-foreground" data-testid="profile-handle-allowance">
            You can change it {changesLeft === 1 ? "once more" : "twice"} in any 14 days. Your old handle keeps sending people here for 30 days.
          </p>
          <PausedWhenReadOnly>
            <Button onClick={() => void save()} disabled={saving || status.state !== "available"} data-testid="profile-handle-save">
              {saving ? <BusyLabel>Saving…</BusyLabel> : "Change handle"}
            </Button>
          </PausedWhenReadOnly>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="profile-handle-allowance">
          You've changed your handle twice in the last 14 days. You can change it again on {nextChangeAt ? day(nextChangeAt) : "a later day"}.
        </p>
      )}
    </ProfileCard>
  );
}

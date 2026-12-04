/**
 * @purpose Profile → Email (launch Phase 12, increment 1): the member's two list-email switches, Fact of the Day and Product news, read from and saved to /api/users/me/email-choices. Loading, per-switch saving, saved, and failed-with-retry states; works during a read-only pause, since list email keeps sending then. While a spam report or a hard bounce stands for the member's address (increment 4), the switches say so and cannot be turned on.
 * @subsystem accounts-auth
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Loader2, CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/switch";
import { PROFILE_SECTIONS, PROFILE_SECTION_ANCHOR } from "@/lib/profileLanding";

const BASE_URL = import.meta.env.BASE_URL ?? "/";
const ENDPOINT = `${BASE_URL}api/users/me/email-choices`;
const EMAIL_CHOICES_QUERY_KEY = ["users", "me", "email-choices"] as const;

type Topic = "fact_of_the_day" | "product_news";
type Choices = Record<Topic, boolean>;
/** Why list email can't be turned on for this address, in the server's words, or null. */
type Blocked = { reason: "complaint" | "hard_bounce"; message: string } | null;
type EmailChoices = { choices: Choices; blocked: Blocked };

const TOPICS: { topic: Topic; name: string; line: string }[] = [
  { topic: "fact_of_the_day", name: "Fact of the Day", line: "One fact a day, made about you. Daily." },
  { topic: "product_news", name: "Product news", line: "What's new on Overhype.me. Occasional — none yet." },
];

async function fetchChoices(): Promise<EmailChoices> {
  const res = await fetch(ENDPOINT, { credentials: "include", cache: "no-store" });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const data = (await res.json()) as { choices: Choices; blocked?: Blocked };
  return { choices: data.choices, blocked: data.blocked ?? null };
}

export function EmailChoicesSection() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: EMAIL_CHOICES_QUERY_KEY, queryFn: fetchChoices });
  const [saving, setSaving] = useState<Topic | null>(null);
  const [saved, setSaved] = useState<Topic | null>(null);
  const [failed, setFailed] = useState<{ topic: Topic; subscribed: boolean; message: string } | null>(null);

  async function save(topic: Topic, subscribed: boolean) {
    setSaving(topic);
    setSaved(null);
    setFailed(null);
    try {
      const res = await fetch(ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ topic, subscribed }),
      });
      const data = (await res.json().catch(() => ({}))) as { choices?: Choices; blocked?: Blocked; error?: string };
      if (res.status === 409 && data.blocked) {
        // Refused: the address is blocked. The notice says why; there is nothing to retry.
        queryClient.setQueryData<EmailChoices>(EMAIL_CHOICES_QUERY_KEY, (prev) => prev && { ...prev, blocked: data.blocked ?? null });
        return;
      }
      if (!res.ok || !data.choices) {
        setFailed({ topic, subscribed, message: data.error ?? "That didn't save." });
        return;
      }
      queryClient.setQueryData<EmailChoices>(EMAIL_CHOICES_QUERY_KEY, { choices: data.choices, blocked: data.blocked ?? null });
      setSaved(topic);
    } catch {
      setFailed({ topic, subscribed, message: "Network error." });
    } finally {
      setSaving(null);
    }
  }

  return (
    <div id={PROFILE_SECTIONS.email} className={`bg-card border-2 border-border p-6 rounded-sm shadow mb-8 ${PROFILE_SECTION_ANCHOR}`} data-testid="email-choices">
      <h2 className="font-display text-xl uppercase tracking-wide text-foreground mb-4 border-b border-border pb-4 flex items-center gap-2">
        <Mail className="w-5 h-5 text-primary" /> Email
      </h2>
      <p className="text-sm text-muted-foreground mb-5">Choose which emails you get. Account and billing emails always arrive.</p>

      {query.isPending && (
        <p className="text-sm text-muted-foreground flex items-center gap-2" data-testid="email-choices-loading">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading your email choices…
        </p>
      )}

      {query.isError && (
        <div className="flex items-center gap-3" data-testid="email-choices-load-failed">
          <p className="text-sm text-destructive font-medium">Your email choices didn't load.</p>
          <Button variant="outline" size="sm" onClick={() => { void query.refetch(); }}>Try again</Button>
        </div>
      )}

      {query.data?.blocked && (
        <p className="text-sm text-destructive font-medium mb-4" role="status" data-testid="email-choices-blocked">{query.data.blocked.message}</p>
      )}

      {query.data && (
        <div className="space-y-4">
          {TOPICS.map(({ topic, name, line }) => {
            const on = query.data.choices[topic];
            // Blocked: an off switch stays off (turning it on would not deliver); an on one can still be turned off.
            const locked = !!query.data.blocked && !on;
            return (
              <div key={topic} className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-sm text-foreground" id={`email-choice-${topic}-label`}>{name}</p>
                  <p className="text-xs text-muted-foreground">{line}</p>
                </div>
                <div className="flex items-center gap-2">
                  {saving === topic && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" aria-label="Saving" />}
                  <Switch
                    checked={on}
                    onCheckedChange={(next) => { void save(topic, next); }}
                    aria-labelledby={`email-choice-${topic}-label`}
                    disabled={saving !== null || locked}
                    data-testid={`email-choice-${topic}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {failed && (
        <div className="flex items-center gap-3 mt-4" data-testid="email-choices-save-failed">
          <p className="text-xs text-destructive font-medium">{failed.message}</p>
          <Button variant="outline" size="sm" onClick={() => { void save(failed.topic, failed.subscribed); }}>Try again</Button>
        </div>
      )}
      {saved && !failed && (
        <div className="flex items-center gap-2 mt-4" role="status" data-testid="email-choices-saved">
          <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
          <p className="text-xs text-green-400">Saved.</p>
        </div>
      )}
    </div>
  );
}

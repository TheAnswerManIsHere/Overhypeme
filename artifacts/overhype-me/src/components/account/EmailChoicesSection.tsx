/**
 * @purpose Profile → Email (launch Phase 12, increment 1): the member's two list-email switches, Fact of the Day and Product news, read from and saved to /api/users/me/email-choices. Loading, per-switch saving, saved, and failed-with-retry states; works during a read-only pause, since list email keeps sending then.
 * @subsystem accounts-auth
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Loader2, CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";

const BASE_URL = import.meta.env.BASE_URL ?? "/";
const ENDPOINT = `${BASE_URL}api/users/me/email-choices`;
export const EMAIL_CHOICES_QUERY_KEY = ["users", "me", "email-choices"] as const;

type Topic = "fact_of_the_day" | "product_news";
type Choices = Record<Topic, boolean>;

const TOPICS: { topic: Topic; name: string; line: string }[] = [
  { topic: "fact_of_the_day", name: "Fact of the Day", line: "One fact a day, made about you. Daily." },
  { topic: "product_news", name: "Product news", line: "What's new on Overhype.me. Occasional — none yet." },
];

async function fetchChoices(): Promise<Choices> {
  const res = await fetch(ENDPOINT, { credentials: "include", cache: "no-store" });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return ((await res.json()) as { choices: Choices }).choices;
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
      const data = (await res.json().catch(() => ({}))) as { choices?: Choices; error?: string };
      if (!res.ok || !data.choices) {
        setFailed({ topic, subscribed, message: data.error ?? "That didn't save." });
        return;
      }
      queryClient.setQueryData(EMAIL_CHOICES_QUERY_KEY, data.choices);
      setSaved(topic);
    } catch {
      setFailed({ topic, subscribed, message: "Network error." });
    } finally {
      setSaving(null);
    }
  }

  return (
    <div id="email" className="bg-card border-2 border-border p-6 rounded-sm shadow mb-8 scroll-mt-24" data-testid="email-choices">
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

      {query.data && (
        <div className="space-y-4">
          {TOPICS.map(({ topic, name, line }) => {
            const on = query.data[topic];
            return (
              <div key={topic} className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-sm text-foreground" id={`email-choice-${topic}-label`}>{name}</p>
                  <p className="text-xs text-muted-foreground">{line}</p>
                </div>
                <div className="flex items-center gap-2">
                  {saving === topic && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" aria-label="Saving" />}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-labelledby={`email-choice-${topic}-label`}
                    disabled={saving !== null}
                    onClick={() => { void save(topic, !on); }}
                    data-testid={`email-choice-${topic}`}
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 transition-colors focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-card disabled:opacity-60 ${
                      on ? "bg-primary border-primary" : "bg-secondary border-border"
                    }`}
                  >
                    <span
                      className={`pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform mt-0.5 ${
                        on ? "translate-x-5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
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

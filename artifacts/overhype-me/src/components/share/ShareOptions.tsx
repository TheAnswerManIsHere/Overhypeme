/**
 * @purpose The one set of share options for a fact, a meme or an Overhype (launch Phase 6, increment 2; plan docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 2): copy link, the device's own share sheet where the browser has one, X, Facebook, WhatsApp, Telegram, LinkedIn, and email through the invite route. Each records the share when it is handed off (`logShareIntent`).
 * @subsystem studio
 *
 * **Every button calls its browser API inside the tap (#854).** Browsers let
 * `navigator.share`, `window.open` and the clipboard run only during a tap's
 * user activation, and an `await` uses that window up, so the copy and links
 * arrive as props, already loaded.
 */
import { pickVoiceLine } from "@/lib/voiceLines";
import { withShareMarker } from "@/lib/shareMarker";
import { useRef, useState } from "react";
import { Check, Copy, Mail, Send, Share2 } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/Button";
import { Turnstile, type TurnstileHandle } from "@/components/ui/Turnstile";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { useWebShareSupport } from "./useWebShareSupport";
import { logShareIntent, type ShareIntentPlatform, type ShareItem } from "./shareIntent";
import { IconFacebook, IconLinkedIn, IconTelegram, IconWhatsApp, IconX } from "./shareIcons";
import { failureCopy, failureFromResponse } from "@/lib/failure-copy";

/** Phase 17, increment 1: the invite's failures, worded here, never by the server's text. */
const SHARE_EMAIL_FAILED = { fallback: "The email didn't send. Check the address and try again." };

export interface ShareOptionsProps {
  /** What is shared, for the record; null shares a page that is no item (the site itself). */
  item: ShareItem | null;
  /** The link every option carries. */
  url: string;
  /** A short title (the share sheet's). */
  title: string;
  /** The sentence that goes with the link. */
  text: string;
  /** The X composer link the server built (its text fitted to X's length); built here from `text` when absent. */
  twitterIntentUrl?: string;
  /** The recipient's name, for an invite to a personalised fact page; a meme or an Overhype needs none. */
  recipientName?: string;
  /** Called once a share has been handed off, e.g. to close the dialog. */
  onShared?: () => void;
}

/** The email button names what it sends (David, 2026-12-10: "Send {thing being sent}"). */
export function sendLabel(item: ShareItem | null): string {
  if (!item) return "Send invite";
  return item.kind === "overhype" ? "Send Overhype" : item.kind === "meme" ? "Send meme" : "Send fact";
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function popup(url: string): void {
  window.open(url, "_blank", "width=600,height=480,noopener,noreferrer");
}

/** Each site's share window, from the link and the sentence. */
function platformUrls(url: string, text: string, twitterIntentUrl?: string): Record<"twitter" | "facebook" | "whatsapp" | "telegram" | "linkedin", string> {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  return {
    twitter: twitterIntentUrl ?? `https://twitter.com/intent/tweet?text=${t}&url=${u}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`,
    telegram: `https://t.me/share/url?url=${u}&text=${t}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${u}`,
  };
}

export function ShareOptions({ item, url: rawUrl, title, text, twitterIntentUrl, recipientName, onShared }: ShareOptionsProps) {
  // Every link handed out carries the share marker, so its opening is counted
  // (launch Phase 13, increment 1). Idempotent for a link the server marked.
  const url = withShareMarker(rawUrl);
  const { toast } = useToast();
  const { isAuthenticated } = useAuth();
  const webShareSupported = useWebShareSupport();
  const [copied, setCopied] = useState(false);

  const shared = (platform: ShareIntentPlatform) => {
    logShareIntent(item, platform, isAuthenticated);
  };

  const handleCopy = () => {
    const done = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
      toast({ title: pickVoiceLine("linkCopied"), description: "Paste it anywhere." });
      shared("copy_link");
    };
    const failed = () => toast({ title: "Couldn't copy the link", description: "Long-press the address bar to copy it.", variant: "destructive" });
    try {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(url).then(done, failed);
        return;
      }
      // Without the Clipboard API (rare): the old selection copy.
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      // A copy the browser refuses answers false: said, never counted as shared (Astra, PR #1846 round 1).
      const copied = document.execCommand("copy");
      document.body.removeChild(ta);
      if (copied) done();
      else failed();
    } catch {
      failed();
    }
  };

  const handleWebShare = () => {
    navigator.share({ title, text, url }).then(
      () => {
        shared("web_share");
        onShared?.();
      },
      (err: unknown) => {
        // AbortError: the sheet was dismissed, a choice and not an error.
        if (err instanceof Error && err.name === "AbortError") return;
        toast({ title: "Couldn't share", description: "Try Copy link instead.", variant: "destructive" });
      },
    );
  };

  const links = platformUrls(url, text, twitterIntentUrl);
  const site = (platform: keyof typeof links) => () => {
    popup(links[platform]);
    shared(platform);
  };

  return (
    <div className="space-y-4" data-testid="share-options">
      <div className="flex flex-col gap-2" role="group" aria-label="Share options">
        {webShareSupported && (
          <BigButton testId="share-modal-web-share" label="Share" icon={<Share2 className="h-5 w-5" />} onClick={handleWebShare} />
        )}
        <BigButton
          testId="share-modal-copy-link"
          label={copied ? "Copied" : "Copy link"}
          icon={copied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
          onClick={handleCopy}
        />
      </div>

      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Share on">
        <SiteButton testId="share-modal-twitter" label="X / Twitter" icon={<IconX />} brand="#1d9bf0" onClick={site("twitter")} />
        <SiteButton testId="share-modal-whatsapp" label="WhatsApp" icon={<IconWhatsApp />} brand="#25d366" onClick={site("whatsapp")} />
        <SiteButton testId="share-modal-facebook" label="Facebook" icon={<IconFacebook />} brand="#1877f2" onClick={site("facebook")} />
        <SiteButton testId="share-modal-linkedin" label="LinkedIn" icon={<IconLinkedIn />} brand="#0a66c2" onClick={site("linkedin")} />
        <SiteButton testId="share-modal-telegram" label="Telegram" icon={<IconTelegram />} brand="#0088cc" onClick={site("telegram")} wide />
      </div>

      <EmailInvite item={item} url={url} recipientName={recipientName} onSent={() => shared("email")} />
    </div>
  );
}

function BigButton({ testId, label, icon, onClick }: { testId: string; label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={[
        "group flex w-full items-center gap-4 rounded-lg border-2 border-border bg-secondary",
        "px-5 py-3 text-left transition-all duration-200",
        "hover:border-primary hover:bg-primary/5 hover:text-primary",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "active:scale-[0.99]",
      ].join(" ")}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-md bg-background text-foreground group-hover:bg-primary/10 group-hover:text-primary">
        {icon}
      </span>
      <span className="font-display text-lg uppercase tracking-wide">{label}</span>
    </button>
  );
}

function SiteButton({ testId, label, icon, brand, onClick, wide }: { testId: string; label: string; icon: React.ReactNode; brand: string; onClick: () => void; wide?: boolean }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      style={{ ["--brand" as string]: brand }}
      className={[
        "flex items-center gap-2 rounded-sm border border-border bg-background px-3 py-2.5 text-xs font-bold text-muted-foreground transition-all",
        "hover:border-[var(--brand)] hover:text-[var(--brand)]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        wide ? "col-span-2" : "",
      ].join(" ")}
    >
      {icon} {label}
    </button>
  );
}

/**
 * Email goes through `POST /api/share/invite`, which rebuilds the link on our
 * own address and refuses an item the sender may not view. A signed-out
 * sender passes Turnstile first; it mounts only once an address is typed, so
 * nobody who never emails loads the third-party script.
 */
function EmailInvite({ item, url, recipientName, onSent }: { item: ShareItem | null; url: string; recipientName?: string; onSent: () => void }) {
  const { toast } = useToast();
  const { isAuthenticated } = useAuth();
  const needsCaptcha = !isAuthenticated;
  const captchaRef = useRef<TurnstileHandle>(null);
  const [captchaToken, setCaptchaToken] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const valid = EMAIL_REGEX.test(email.trim());
  const canSend = valid && !sending && (!needsCaptcha || !!captchaToken);

  async function send() {
    if (!canSend) return;
    // Enter in the box reaches here past the paused button.
    if (isReadOnlyNow()) { noteReadOnlyRefusal(); return; }
    setSending(true);
    try {
      const res = await fetch("/api/share/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientEmail: email.trim(),
          ...(recipientName ? { recipientName } : {}),
          shareUrl: url,
          ...(needsCaptcha ? { captchaToken } : {}),
        }),
      });
      if (res.ok) {
        toast({ title: pickVoiceLine("inviteSent"), description: `Email sent to ${email.trim()}` });
        setSent(true);
        setEmail("");
        onSent();
      } else {
        toast({ title: "Couldn't send", description: failureCopy(await failureFromResponse(res), SHARE_EMAIL_FAILED), variant: "destructive" });
      }
    } catch (err) {
      toast({ title: "Couldn't send", description: failureCopy(err, SHARE_EMAIL_FAILED), variant: "destructive" });
    } finally {
      setSending(false);
      // A token is single-use: ask for a fresh one whatever the outcome.
      if (needsCaptcha) {
        setCaptchaToken("");
        captchaRef.current?.reset();
      }
    }
  }

  return (
    <div className="rounded-2xl border border-primary/15 bg-secondary p-4" data-testid="share-modal-email">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
        <Mail className="h-3.5 w-3.5" /> Send by email
      </p>
      {sent ? (
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm font-medium text-green-500">
            <Check className="h-4 w-4 shrink-0" /> Sent!
          </span>
          <button type="button" onClick={() => setSent(false)} className="text-xs text-muted-foreground underline transition-colors hover:text-foreground">
            Send another
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <input
            type="email"
            aria-label="Their email address"
            value={email}
            onChange={(e) => { setEmail(e.target.value); if (error) setError(""); }}
            onBlur={() => setError(email.trim() && !valid ? "That doesn't look like an email address. Check it?" : "")}
            onKeyDown={(e) => e.key === "Enter" && canSend && void send()}
            placeholder={`${(recipientName ?? "friend").toLowerCase().split(" ")[0] || "friend"}@example.com`}
            className={`w-full rounded-[14px] border bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground ${error ? "border-destructive" : "border-border focus:border-primary"}`}
          />
          {error && <p className="text-xs leading-snug text-destructive">{error}</p>}
          {needsCaptcha && valid && (
            <Turnstile ref={captchaRef} size="flexible" onVerify={setCaptchaToken} onExpire={() => setCaptchaToken("")} />
          )}
          <PausedWhenReadOnly className="w-full">
            <Button variant="primary" className="w-full gap-2" onClick={() => void send()} disabled={!canSend} isLoading={sending}>
              <Send className="h-3.5 w-3.5" /> {sendLabel(item)}
            </Button>
          </PausedWhenReadOnly>
        </div>
      )}
    </div>
  );
}

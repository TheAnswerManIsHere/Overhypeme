/**
 * @purpose The screen an account that came in without an invite is shown when the server refuses it contributing (launch Phase 18, increment 1): it says the site is invite-only for now, never that the account did anything wrong, and keeps every way on open — looking around, the account's own pages, support, signing out and deleting the account.
 * @subsystem accounts-auth
 */
import { Link } from "wouter";
import { useSignOut } from "@/hooks/use-sign-out";
import { Button } from "@/components/ui/Button";
import { AccountStateShell } from "@/components/account/AccountStateShell";

export default function AccountInviteOnly() {
  const signOut = useSignOut();
  return (
    <AccountStateShell title="Overhype.me is invite-only for now">
      <p className="text-muted-foreground text-sm">
        Submitting facts, commenting, reacting and making memes are open to invited members while we get started. You can still look around and manage your account.
      </p>
      <p className="text-sm text-muted-foreground">
        Want in? <Link href="/support?category=account" className="underline hover:text-primary" data-testid="invite-only-support">Ask us on the support page</Link>.
      </p>
      <div className="flex flex-col gap-2">
        <Link href="/" className="underline hover:text-primary text-sm" data-testid="invite-only-browse">Keep looking around</Link>
        <Link href="/profile" className="underline hover:text-primary text-sm" data-testid="invite-only-account">Your account</Link>
        <Link href="/account/deletion" className="underline hover:text-primary text-sm" data-testid="invite-only-delete">Delete this account</Link>
      </div>
      <Button onClick={() => void signOut()} className="w-full">Sign out</Button>
    </AccountStateShell>
  );
}

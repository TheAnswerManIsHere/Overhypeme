/**
 * @purpose The not-found page (Phase 17, increment 2; F33, F7, F42): inside the site's frame, one of David's rotating lines, and a way back to the facts. Unknown routes, old `/hashtags/…` links and unknown help pages all reach it.
 * @subsystem public-site
 */
import { useDeadEndScreen } from "@/hooks/use-identity-gate";
import { Link } from "wouter";
import { Compass } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { VoiceLine } from "@/components/VoiceLine";

export default function NotFound() {
  useDeadEndScreen();
  return (
    <Layout>
      <div className="max-w-xl mx-auto px-4 py-20 text-center" data-testid="not-found">
        <Compass className="w-16 h-16 text-primary mx-auto mb-6 opacity-80" aria-hidden="true" />
        <h1 className="font-display text-3xl uppercase mb-4 text-foreground">Page not found</h1>
        <p className="text-muted-foreground text-lg mb-8" data-testid="not-found-line">
          <VoiceLine k="notFound" />
        </p>
        <Link href="/">
          <Button size="lg" variant="outline">Back to the facts</Button>
        </Link>
      </div>
    </Layout>
  );
}

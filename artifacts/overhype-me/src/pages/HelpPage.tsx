/**
 * @purpose Member help at its own public address (launch Phase 13, increment 5, amendment): `/help` lists every topic with search, and `/help/<page>` shows one page, readable signed out, suspended or during read-only mode, so a support reply can link to an answer. An address that moved (the Hypium rename) is replaced by its new one; an unknown page is the not-found page.
 * @subsystem public-site
 */
import { useEffect, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { Layout } from "@/components/layout/Layout";
import { MemberHelpView } from "@/components/help/MemberHelpView";
import { movedHelpAddress } from "@/components/help/memberHelpMoved";
import { MEMBER_HELP_INDEX_TITLE, findMemberHelpPage } from "@/generated/memberHelp/manifest";
import NotFound from "@/pages/not-found";

function sectionFromAddress(): string {
  try { return decodeURIComponent(window.location.hash.replace(/^#/, "")); } catch { return ""; }
}

export default function HelpPage() {
  const [, params] = useRoute("/help/:page");
  const [, setLocation] = useLocation();
  const page = params?.page ?? "";
  const meta = page === "" ? null : findMemberHelpPage(page);
  const [section, setSection] = useState(sectionFromAddress);

  // The section is the address's fragment, which the router does not watch:
  // follow it on Back, Forward and a hand-edited fragment.
  useEffect(() => {
    const follow = () => setSection(sectionFromAddress());
    window.addEventListener("popstate", follow);
    window.addEventListener("hashchange", follow);
    return () => {
      window.removeEventListener("popstate", follow);
      window.removeEventListener("hashchange", follow);
    };
  }, []);

  // An old address (a page or passage renamed with the currency) is replaced by its new one, so a link
  // in an old email or reply still opens its answer; replace, so Back does not bounce through it.
  const moved = page === "" ? null : movedHelpAddress(page, section);
  useEffect(() => {
    if (!moved) return;
    const hash = moved.section ? `#${encodeURIComponent(moved.section)}` : "";
    setLocation(`/help/${moved.page}`, { replace: true });
    if (hash) window.history.replaceState(window.history.state, "", `${window.location.pathname}${hash}`);
    setSection(moved.section);
  }, [moved?.page, moved?.section]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    document.title = `${meta ? meta.title : MEMBER_HELP_INDEX_TITLE} · Overhype.me`;
  }, [meta]);

  if (moved) return null;
  if (page !== "" && !meta) return <NotFound />;

  return (
    <Layout>
      <div className="mx-auto w-full max-w-3xl px-4 py-8" data-testid="member-help-page">
        <MemberHelpView
          surface="page"
          page={page}
          section={section}
          onHelpNavigate={(to, frag) => {
            const hash = frag ? `#${encodeURIComponent(frag)}` : "";
            if (to !== page) {
              // A page change is the router's one history entry; the fragment joins it.
              setLocation(to === "" ? "/help" : `/help/${to}`);
              if (hash) window.history.replaceState(window.history.state, "", `${window.location.pathname}${hash}`);
            } else if (frag !== section) {
              // Another section of this page is its own entry, so Back returns to the last answer.
              window.history.pushState(window.history.state, "", `${window.location.pathname}${window.location.search}${hash}`);
            }
            setSection(frag);
            if (!frag) window.scrollTo({ top: 0 });
          }}
        />
      </div>
    </Layout>
  );
}

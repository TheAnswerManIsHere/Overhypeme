/**
 * @purpose Member help at its own public address (launch Phase 13, increment 5, amendment): `/help` lists every topic with search, and `/help/<page>` shows one page, readable signed out, suspended or during read-only mode, so a support reply can link to an answer. An unknown page is the not-found page.
 * @subsystem public-site
 */
import { useEffect, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { Layout } from "@/components/layout/Layout";
import { MemberHelpView } from "@/components/help/MemberHelpView";
import { MEMBER_HELP_INDEX_TITLE, findMemberHelpPage } from "@/generated/memberHelp/manifest";
import NotFound from "@/pages/not-found";

export default function HelpPage() {
  const [, params] = useRoute("/help/:page");
  const [, setLocation] = useLocation();
  const page = params?.page ?? "";
  const meta = page === "" ? null : findMemberHelpPage(page);
  const [section, setSection] = useState(() => {
    try { return decodeURIComponent(window.location.hash.replace(/^#/, "")); } catch { return ""; }
  });

  useEffect(() => {
    document.title = `${meta ? meta.title : MEMBER_HELP_INDEX_TITLE} · Overhype.me`;
  }, [meta]);

  if (page !== "" && !meta) return <NotFound />;

  return (
    <Layout>
      <div className="mx-auto w-full max-w-3xl px-4 py-8" data-testid="member-help-page">
        <MemberHelpView
          surface="page"
          page={page}
          section={section}
          onHelpNavigate={(to, frag) => {
            const path = to === "" ? "/help" : `/help/${to}`;
            if (to !== page) setLocation(path);
            // The section lives in the fragment, which the router does not watch.
            window.history.replaceState(window.history.state, "", `${window.location.pathname}${frag ? `#${encodeURIComponent(frag)}` : ""}`);
            setSection(frag);
            if (!frag) window.scrollTo({ top: 0 });
          }}
        />
      </div>
    </Layout>
  );
}

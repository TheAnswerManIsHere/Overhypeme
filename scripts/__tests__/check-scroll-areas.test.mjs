import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OWNER, scanSource, scanTree } from "../check-scroll-areas.mjs";

const at = "artifacts/overhype-me/src/pages/Anything.tsx";
const caught = (line, rel = at) => scanSource(rel, line).length === 1;

describe("an area scrolls only through the one component", () => {
  it("catches every way one gets written", () => {
    for (const line of [
      `<div className="flex-1 overflow-y-auto">`,
      `<ul className="max-h-64 overflow-auto">`,
      `cn("hidden md:block", wide && "md:overflow-x-scroll")`,
      `"[&_pre]:overflow-x-auto"`,
      `<div className="!overflow-auto">`,
      `<div className="[overflow:auto]">`,
      `<div className="[overflow-x:scroll]">`,
      `<div style={{ overflowY: "auto" }}>`,
      `<div style={{ overflow: open ? "auto" : "hidden" }}>`,
      `el.style.overflow = "scroll";`,
      `el.style.setProperty("overflow-x", "auto");`,
      `<div className="overflow-x-hidden">`,
      `<div style={{ overflowX: "hidden" }}>`,
    ]) assert.ok(caught(line), line);
  });

  it("catches a stylesheet's rule and a page's own markup", () => {
    assert.ok(caught("  overflow-y: auto;", "artifacts/overhype-me/src/index.css"));
    assert.ok(caught("  overflow: hidden auto;", "artifacts/overhype-me/src/index.css"));
    assert.ok(caught("  overflow-x: hidden;", "artifacts/overhype-me/src/index.css"));
    assert.ok(caught(`<pre style="overflow:auto">`, "artifacts/overhype-me/public/x.html"));
  });

  it("leaves alone what does not scroll", () => {
    for (const line of [
      `<div className="overflow-hidden rounded">`,
      `<div className="overflow-x-clip">`,
      `<div className="overflow-visible">`,
      `<Scroller axis="y" frame="max-h-64">`,
      `<DialogContent scrolls className="sm:max-w-md">`,
      `if (getComputedStyle(n).overflowY === "auto") return true;`,
      `// overflow-y-auto`,
      `/* overflow: auto */`,
      `el.scrollIntoView({ behavior: "auto" });`,
    ]) assert.ok(!caught(line), line);
  });

  it("allows the component, and the admin page's own scroll on its one line", () => {
    assert.ok(!caught(`"overflow-y-auto overflow-x-hidden"`, OWNER));
    const layout = "artifacts/overhype-me/src/components/admin/AdminLayout.tsx";
    const pane = `  return <div ref={ref} className="flex-1 overflow-auto" data-page-scroll="">{children}</div>;`;
    assert.ok(!caught(pane, layout));
    assert.ok(caught(pane), "in any other file");
    assert.ok(caught(`<nav className="overflow-y-auto">`, layout));
  });

  it("holds in the tree today", () => {
    const { files, violations } = scanTree();
    assert.ok(files > 100);
    assert.deepEqual(violations, []);
  });
});

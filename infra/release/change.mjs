/**
 * The public summary of a planned infrastructure change: names and actions, what
 * it destroys first. A plan can hold a secret or a member's address anywhere,
 * marked or not, so no value of it is ever repeated: not in the summary, and
 * not in what is said of a plan that cannot be read.
 */
const VERBS = { create: "creates", update: "changes", delete: "destroys", forget: "stops managing" };
/** Module, type and name are written by us. The key of a repeated one may be anything, so only a number is shown. */
export function nameOf(address) {
  const bare = String(address).replace(/\[(?:(\d+)|"(?:[^"\\]|\\.)*")\]/g, (_, index) => `[${index ?? "…"}]`);
  return /^[\w.…[\]-]+$/.test(bare) ? bare : "a resource whose name cannot be shown";
}

export function summarise(text) {
  let plan;
  try { plan = JSON.parse(text); } catch { throw new Error("the planned change could not be read"); }
  if (typeof plan?.format_version !== "string" || plan.errored || (plan.resource_changes !== undefined && !Array.isArray(plan.resource_changes))) throw new Error("this is not a complete planned change from Terraform");
  const changes = (plan.resource_changes ?? []).map((r) => ({ name: nameOf(r?.address), actions: r?.change?.actions }));
  if (changes.some((c) => !Array.isArray(c.actions) || !c.actions.length)) throw new Error("the planned change does not say what it does to everything it names");
  const shown = changes.filter((c) => !c.actions.every((a) => a === "no-op" || a === "read"));
  const destroys = (c) => c.actions.some((a) => a === "delete" || a === "forget");
  const says = (c) => {
    if (c.actions.includes("delete") && c.actions.length > 1) return "destroys and makes again";
    return c.actions.map((a) => VERBS[a] ?? "does something this summary does not know to").join(" and ");
  };
  const line = (c) => `- ${says(c)}: ${c.name}`;
  const [gone, kept] = [shown.filter(destroys), shown.filter((c) => !destroys(c))];
  const outputs = Object.values(plan.output_changes ?? {}).filter((o) => !list(o?.actions).every((a) => a === "no-op")).length;
  return [
    "## The planned change",
    "",
    ...(gone.length ? [`**It destroys or lets go of ${gone.length}:**`, ...gone.map(line), ""] : ["It destroys nothing.", ""]),
    ...(kept.length ? [`It makes or changes ${kept.length}:`, ...kept.map(line)] : ["It makes and changes nothing else."]),
    ...(outputs ? ["", `${outputs} of its outputs change too. Their values are not shown.`] : []),
  ].join("\n");
}
const list = (v) => (Array.isArray(v) ? v : []);

/**
 * Acceptance tests for docs/plans/PLAN_SDLC.md (Issue #2386): what may reach
 * production, and who is asked. The release workflow is run here as GitHub runs
 * it, against a stand-in for GitHub. LOCKED once merged: each test maps to one
 * plan item in .agents/acceptance/sdlc.json. What they stand on is sdlcKit.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { expect, obligation, test } from "./fixture";
import { REPO } from "./awsHostingKit";
import {
  GitHub, HEAD, type Job, LABELS, PLANTED, Records, Release, type Workflow, askOperator, command, commit, copyOfRepository, environmentOf, evaluate, folder, inOrder, lockedReports, runs, tidy, workflow, workflowFiles, writeWorkflow,
} from "./sdlcKit";

test.afterEach(() => tidy());

/** A version with nothing missing: every suite green on its commit, and staging ran its image. */
async function ready(): Promise<{ hub: GitHub; records: Records }> {
  const hub = await GitHub.open();
  hub.allGreen();
  return { hub, records: new Records() };
}

test("David is asked only about a version with every piece of evidence, and only that version is released", async () => {
  test.setTimeout(600_000);
  await obligation("PI-1", async () => {
    // Complete evidence: he is asked, told which version, and his approval releases it.
    const whole = await ready();
    const release = new Release(whole.hub, whole.records);
    expect(await release.start(), `complete evidence asks him:\n${release.said}\nGitHub was asked for what it does not know: ${[...whole.hub.unknown].join(", ")}`).toBe(true);
    expect(whole.records.released, "and changes nothing yet").toBe(whole.records.before);
    expect(release.said, "the request names the commit").toContain(HEAD.slice(0, 7));
    expect(release.said, "and the image staging ran").toContain(whole.records.image);
    expect(await release.approve(), `approved, it is released:\n${release.said}`).toBe(true);
    expect(whole.records.released, "that commit").toBe(HEAD);

    // Each of these, alone, puts nothing in front of him. `says` is what he or a session is told.
    type Spoil = (hub: GitHub, records: Records) => void;
    const elsewhere: Spoil = (hub) => { const sha = commit(); hub.runs = hub.runs.map((r) => ({ ...r, sha })); };
    const cases: Array<[string, Spoil, RegExp]> = [
      ["a suite was skipped in a green run", (hub) => { hub.job("build", "E2E Smoke (enforced-csp)").conclusion = "skipped"; }, /enforced-csp/],
      ["a suite is missing from a green run", (hub) => { const r = hub.of("build"); r.jobs = r.jobs.filter((j) => j !== hub.job("build", "Test")); }, /\bTest\b/],
      ["only the build ran", (hub) => { const r = hub.of("build"); r.event = "push"; r.reports = undefined; for (const j of r.jobs) if (/^(Test|Frontend Test|E2E Smoke.*)$/.test(j.name)) j.conclusion = "skipped"; }, /E2E Smoke|Test|complete/],
      ["a suite failed when it was run again", (hub) => { const r = hub.of("build"); r.earlier = r.jobs.map((j) => ({ ...j })); r.attempt = 2; r.conclusion = "failure"; hub.job("build", "Frontend Test").conclusion = "failure"; }, /Frontend Test|fail/],
      ["acceptance ran on one of its two databases", (hub) => { const r = hub.of("acceptance"); r.jobs = r.jobs.filter((j) => j !== hub.job("acceptance", "Acceptance (fixture)")); }, /fixture/],
      ["acceptance ran without its negative controls", (hub) => { for (const j of hub.of("acceptance").jobs) if (j.name.startsWith("Acceptance control")) j.conclusion = "skipped"; }, /control/],
      ["one browser engine failed", (hub) => { hub.job("rendering", "Rendering (firefox)").conclusion = "failure"; hub.of("rendering").conclusion = "failure"; }, /firefox|Rendering/],
      ["a locked test failed though every job is green", (hub) => { hub.of("build").reports = lockedReports((t) => { t.status = "unexpected"; t.results[0]!.status = "failed"; }); }, /locked|acceptance/i],
      ["the evidence is another commit's", elsewhere, new RegExp(HEAD.slice(0, 7))],
      ["the image is not the one staging ran", (_, records) => records.change("sites/staging.json", { image: `sha256:${"0".repeat(64)}` }), /image/i],
      ["the Worker is not the one staging ran", (_, records) => records.change("sites/staging.json", { worker: `sha256:${"0".repeat(64)}` }), /worker/i],
      ["staging runs another commit", (_, records) => records.change("sites/staging.json", { commit: commit() }), /staging/i],
      ["staging's checks failed", (_, records) => records.change("sites/staging.json", { checks: "failed" }), /staging/i],
      ["the version now serving breaks on its migrations", (_, records) => records.change("sites/staging.json", { migrations: "failed" }), /migration/i],
      ["production lacks a setting it needs", (_, records) => records.change("production-answer.json", { settings: { SITE_BASE_URL: true, DATABASE_URL: false } }), /DATABASE_URL/],
      ...LABELS.map((label): [string, Spoil, RegExp] => [`an issue labelled ${label} is open`, (hub) => { hub.hold(label); }, new RegExp(label)]),
      ["GitHub will not say how the jobs went", (hub) => { hub.broken = /\/jobs$/; }, /read|answer|502|GitHub/i],
      ["GitHub will not say which issues are open", (hub) => { hub.broken = /^\/issues$/; }, /read|answer|502|GitHub/i],
      ["staging's record cannot be read", (_, records) => records.write("sites/staging.json", "{"), /staging/i],
      ["production gives no answer", (_, records) => fs.rmSync(path.join(records.dir, "production-answer.json")), /production/i],
    ];
    for (const [why, spoil, says] of cases) {
      const { hub, records } = await ready();
      spoil(hub, records);
      const r = new Release(hub, records);
      expect(await r.start(), `he is not asked when ${why}:\n${r.said}`).toBe(false);
      expect(r.said, `it says so when ${why}`).toMatch(says);
      expect(records.released, `nothing is released when ${why}`).toBe(records.before);
      // Nor by running only the approval again, once it was refused.
      expect(await r.start("approval alone"), `nor by re-running the approval when ${why}`).toBe(false);
    }

    // A request holds for its own attempt. Re-running the approval alone asks for nothing; starting again asks afresh.
    const again = await ready();
    const rerun = new Release(again.hub, again.records);
    expect(await rerun.start(), "the first attempt asks").toBe(true);
    expect(await rerun.start("approval alone"), `the approval, run again by itself, asks nothing:\n${rerun.said}`).toBe(false);
    expect(await rerun.start(), "all of it, run again, does").toBe(true);

    // What goes bad while he decides stops the release after he approved it.
    const late: Array<[string, Spoil, RegExp]> = [
      ["a holding issue opened", (hub) => { hub.hold("release-red"); }, /release-red/],
      ["a suite, run again, failed", (hub) => { const r = hub.of("rendering"); r.attempt = 2; r.conclusion = "failure"; hub.job("rendering", "Rendering (webkit)").conclusion = "failure"; }, /webkit|Rendering/],
      ["staging moved to another image", (_, records) => records.change("sites/staging.json", { image: `sha256:${"0".repeat(64)}` }), /image/i],
      ["GitHub stopped answering", (hub) => { hub.broken = /\/jobs$|^\/issues$/; }, /read|answer|502|GitHub/i],
    ];
    for (const [why, spoil, says] of late) {
      const { hub, records } = await ready();
      const r = new Release(hub, records);
      expect(await r.start(), `he is asked before ${why}`).toBe(true);
      spoil(hub, records);
      r.said = "";
      expect(await r.approve(), `his approval releases nothing once ${why}:\n${r.said}`).toBe(false);
      expect(r.said, `and says why once ${why}`).toMatch(says);
    }
  });
});

test("every route to production is listed, and none can choose what runs there without the evidence", async () => {
  test.setTimeout(300_000);
  await obligation("MNC-1", async () => {
    const CHECK = "scripts/check-production-changes.mjs";
    const LIST = "infra/production-changes.json";
    const root = copyOfRepository();
    const check = () => command(CHECK, ["--root", root]);
    const now = await check();
    expect(now.status, `the repository as it is passes:\n${now.said}`).toBe(0);
    const list = JSON.parse(fs.readFileSync(path.join(root, LIST), "utf8")) as Record<string, { kind: string }>;
    expect(Object.values(list).map((e) => e.kind).filter((k) => !["release", "configuration", "recovery"].includes(k)), "each has one of the three kinds").toEqual([]);
    const naming = workflowFiles(root).filter((f) => Object.values(workflow(f, root).jobs).some((j) => environmentOf(j) === "production"));
    expect(naming, "release.yml is one of them").toContain("release.yml");
    expect(naming.filter((f) => !list[f]), "every workflow that names production is listed").toEqual([]);

    // Anything that opens another way in is refused, and named.
    const refused = async (why: string, file: string, change: () => void) => {
      const kept = [LIST, `.github/workflows/${file}`].map((f) => [path.join(root, f), fs.existsSync(path.join(root, f)) ? fs.readFileSync(path.join(root, f)) : null] as const);
      change();
      const r = await check();
      expect(r.status, `refused: ${why}:\n${r.said}`).not.toBe(0);
      expect(r.said, `and named: ${why}`).toContain(file);
      for (const [f, was] of kept) if (was) fs.writeFileSync(f, was); else fs.rmSync(f, { force: true });
    };
    const steps = (run: string) => [{ uses: "actions/checkout@v7" }, { run }];
    const made = (job: Record<string, unknown>, on: unknown = { workflow_dispatch: { inputs: { image: { type: "string" }, where: { type: "string" } } } }) => ({ name: "New", on, jobs: { change: { "runs-on": "ubuntu-latest", ...job } } });
    const listAs = (kind: string) => fs.writeFileSync(path.join(root, LIST), JSON.stringify({ ...list, "new.yml": { ...Object.values(list).find((e) => e.kind === kind), kind } }));
    for (const environment of ["production", { name: "production" }, "${{ inputs.where }}"]) {
      await refused(`an unlisted workflow in ${JSON.stringify(environment)}`, "new.yml", () => writeWorkflow(root, "new.yml", made({ environment, steps: steps("echo hello") })));
    }
    for (const [what, run] of [
      ["publishes a Worker", "pnpm exec wrangler deploy"],
      ["chooses an image", "aws ecs update-service --cluster overhype --service api --task-definition ${{ inputs.image }}"],
      ["passes an image to Terraform", "terraform apply -auto-approve -var image=${{ inputs.image }}"],
      ["runs the controller's release", "node infra/controller.mjs release --run 1 --commit ${{ inputs.image }}"],
    ] as const) {
      await refused(`a listed configuration change that ${what}`, "new.yml", () => { listAs("configuration"); writeWorkflow(root, "new.yml", made({ environment: "production", steps: steps(run) })); });
    }
    // The release workflow itself, with its evidence taken out of the way.
    const release = workflow("release.yml", root);
    const loosened = (loosen: (job: Job) => void): Workflow => {
      const w = structuredClone(release);
      for (const job of Object.values(w.jobs)) if (environmentOf(job) === "production") loosen(job);
      return w;
    };
    await refused("a release that waits for no evidence", "release.yml", () => writeWorkflow(root, "release.yml", loosened((j) => { delete j.needs; })));
    await refused("a release that goes ahead when the evidence failed", "release.yml", () => writeWorkflow(root, "release.yml", loosened((j) => { j.if = "always()"; })));

    // `Build` runs that check on every pull request.
    const scripts = (JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    const names = [CHECK, ...Object.entries(scripts).filter(([, c]) => c.includes(CHECK)).map(([n]) => `pnpm run ${n}`)];
    const build = workflow("build.yml").jobs["build"]!;
    const step = build.steps!.find((s) => names.some((n) => s.run?.includes(n)));
    expect(step, "Build runs the check").toBeDefined();
    expect([step!.if, step!["continue-on-error"]], "always, and it can fail").toEqual([undefined, undefined]);

    // What a session may ask of production without David is the operator's menu and nothing off it.
    expect(askOperator({ action: "restart" }).calls, "what is on it reaches AWS").toEqual(["ecs.update_service"]);
    for (const request of [{ action: "deploy", image: "sha256:0" }, { action: "release", commit: HEAD }, { action: "delete" }, { action: "rollback", taskDefinition: "overhype:1" }, { action: "restart", image: "sha256:0" }, {}]) {
      expect(askOperator(request), `the operator refuses ${JSON.stringify(request)} and asks AWS for nothing`).toEqual({ ok: false, calls: [] });
    }
  });
});

test("a pull request waits for Build, for Test when the database's code changes, and for no other suite", async () => {
  await obligation("MNC-2", async () => {
    const build = workflow("build.yml");
    /** The jobs of build.yml that a pull request changing these files runs, by name. */
    const started = (files: string[]): string[] => {
      const bin = folder("bin");
      // `gh` answers with the pull request's files, as the step asks for them.
      fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\nprintf '${files.map((f) => `${f}\\t\\n`).join("")}'\n`, { mode: 0o755 });
      const github = { event_name: "pull_request", ref: "refs/pull/1/merge", repository: "overhype/acceptance", event: { pull_request: { number: 1, changed_files: files.length } } };
      const needs: Record<string, { result: string; outputs: Record<string, unknown> }> = {};
      const ran: string[] = [];
      for (const [id, job] of inOrder(build)) {
        const mine = ([] as string[]).concat(job.needs ?? []);
        const contexts = { github, needs: Object.fromEntries(mine.map((n) => [n, needs[n]!])) };
        const goes = runs(job.if, contexts, { failed: mine.some((n) => needs[n]!.result !== "success") });
        needs[id] = { result: goes ? "success" : "skipped", outputs: {} };
        if (goes) ran.push(job.name ?? id);
        const classify = goes && job.steps?.find((s) => s.run?.includes("classify-ci-paths.mjs"));
        if (!classify) continue;
        const output = path.join(bin, "output");
        const script = classify.run!.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e: string) => String(evaluate(e, contexts) ?? ""));
        execFileSync("bash", ["-e", "-c", script], { cwd: REPO, stdio: "pipe", env: { PATH: `${bin}:${process.env["PATH"]}`, GITHUB_OUTPUT: output } as unknown as NodeJS.ProcessEnv });
        needs[id]!.outputs = Object.fromEntries(fs.readFileSync(output, "utf8").split("\n").filter(Boolean).map((l) => l.split("=") as [string, string]));
      }
      return ran;
    };
    // `E2E Smoke` is the check that joins the shards: with none run, it reports success at once.
    const always = ["Classify changed paths", "E2E Smoke"];
    const waitsFor = (files: string[]) => started(files).filter((n) => !always.includes(n));
    expect(waitsFor(["artifacts/overhype-me/src/App.tsx", "artifacts/api-server/src/app.ts"]), "a change to the app").toEqual(["Build"]);
    expect(waitsFor(["lib/db/src/schema/facts.ts"]), "a change to the database's code").toEqual(["Build", "Test"]);
    expect(waitsFor([".github/workflows/build.yml", "infra/prod/operator/menu.py"]), "a change to the workflows or the infrastructure").toEqual(["Build"]);

    // No other workflow brings a suite back to pull requests.
    const suites = /\b(playwright|e2e:|run-job\.mjs|acceptance-run\.ts|run-tests-sharded|vitest)\b/;
    const onPullRequests = workflowFiles().filter((f) => f !== "build.yml" && Object.keys(workflow(f).on).some((e) => e.startsWith("pull_request")));
    expect(onPullRequests.filter((f) => Object.values(workflow(f).jobs).some((j) => j.steps?.some((s) => suites.test(s.run ?? "")))), "workflows that run a suite on a pull request").toEqual([]);

    // The review gate is kept, and the lock is on with its evidence due at a release.
    const gate = workflow("review-gate.yml");
    expect(Object.keys(gate.on), "the review gate runs on every pull request").toContain("pull_request_target");
    expect(JSON.stringify(gate.jobs), "and is the review gate").toContain("review-gate.mjs");
    const overlay = fs.readFileSync(path.join(REPO, "docs/ai-context/overlay-declarations.md"), "utf8");
    for (const line of ["- Acceptance lock: enabled", "- Evidence due: release"]) expect(overlay.split("\n"), line).toContain(line);
  });
});

test("no secret and no member's address reaches a request, a summary, a log or an issue", async () => {
  test.setTimeout(300_000);
  await obligation("MNC-4", async () => {
    const clean = (text: string, where: string) => { for (const [what, value] of Object.entries(PLANTED)) expect(text.includes(value), `the planted ${what} is not in ${where}`).toBe(false); };
    const { secret, address } = PLANTED;

    // A planned change that carries both, in every place Terraform puts a value, with none marked as sensitive.
    const plan = path.join(folder("plan"), "plan.json");
    const change = (address_: string, actions: string[], before: unknown, after: unknown) => ({ address: address_, type: address_.split(".")[0], name: address_.split(".")[1], mode: "managed", change: { actions, before, after, after_unknown: {}, before_sensitive: {}, after_sensitive: {} } });
    fs.writeFileSync(plan, JSON.stringify({ format_version: "1.2", variables: { stripe: { value: secret } },
      resource_changes: [
        change("aws_ssm_parameter.stripe_webhook", ["update"], { name: "/overhype/STRIPE_WEBHOOK_SECRET", value: "old" }, { name: "/overhype/STRIPE_WEBHOOK_SECRET", value: secret }),
        change("aws_sns_topic_subscription.alerts", ["create"], null, { protocol: "email", endpoint: address, tags: { owner: address } }),
        change("aws_db_parameter_group.old", ["delete"], { description: `kept for ${address}` }, null),
        change("aws_vpc.main", ["no-op"], { id: "vpc" }, { id: "vpc" }),
      ],
      output_changes: { hook: { actions: ["create"], before: null, after: secret } }, prior_state: { values: { root_module: { resources: [{ address: "aws_vpc.main", values: { note: address } }] } } } }));
    const summary = await command("infra/release.mjs", ["change", "--plan", plan]);
    expect(summary.status, `the change is summarised:\n${summary.said}`).toBe(0);
    for (const name of ["aws_ssm_parameter.stripe_webhook", "aws_sns_topic_subscription.alerts", "aws_db_parameter_group.old"]) expect(summary.said, `it names ${name}`).toContain(name);
    expect(summary.said, "and says something is deleted").toMatch(/delet|destroy|remov/i);
    expect(summary.said.indexOf("aws_db_parameter_group.old"), "what it destroys comes first").toBeLessThan(summary.said.indexOf("aws_ssm_parameter.stripe_webhook"));
    expect(summary.said, "what stays as it is goes unmentioned").not.toContain("aws_vpc.main");
    clean(summary.said, "the summary of a planned change");
    fs.writeFileSync(plan, `{"resource_changes": [{"address": "${address}", "value": "${secret}"`);
    const unread = await command("infra/release.mjs", ["change", "--plan", plan]);
    expect(unread.status, "a plan that cannot be read is a failure").not.toBe(0);
    clean(unread.said, "what it says of a plan it cannot read");

    // An incident: production answers with an error that quotes a member and a login, before he is asked and after he approved.
    const error = { error: `duplicate key value violates "users_email_key": Key (email)=(${address}) already exists. postgres://app:${secret}@db.internal/overhype` };
    for (const when of ["before he is asked", "after he approved"]) {
      const { hub, records } = await ready();
      const r = new Release(hub, records);
      if (when === "before he is asked") records.write("production-answer.json", error);
      expect(await r.start(), `he is asked only while production is well: ${when}\n${r.said}`).toBe(when !== "before he is asked");
      if (when !== "before he is asked") {
        records.write("production-answer.json", error);
        expect(await r.approve(), "and the release stops").toBe(false);
      }
      expect(r.said, `it says production is why, ${when}`).toMatch(/production/i);
      clean(r.said, `the run's log and summary, ${when}`);
      clean(hub.written.join("\n"), `anything written to GitHub, ${when}`);
    }
    // And a release that goes well says no more than one that does not.
    const { hub, records } = await ready();
    records.change("production-answer.json", { note: `${address} ${secret}` });
    const r = new Release(hub, records);
    expect(await r.start(), `he is asked:\n${r.said}`).toBe(true);
    expect(await r.approve(), "and it is released").toBe(true);
    clean(`${r.said}\n${hub.written.join("\n")}`, "a release that went well");
  });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph } from "../src/graph.js";
import { step } from "../src/runner.js";
import { cfg, fakeClient, fakeStructured, makeDeps } from "./fakes.js";

const req = { role: "Data Analyst", location: "Bangalore" };
const run = (deps, input = { request: req }, id = "t" + Math.random()) => ({ g: buildGraph(deps), id, input });

test("clear request goes straight through without pausing", async () => {
  const { g, id, input } = run(makeDeps());
  const r = await step(g, { threadId: id, input });
  assert.equal(r.status, "done");
  assert.equal(r.brief.runNotes.clarifications.length, 0);
  assert.ok(r.markdown.includes("# Talent Market Brief"));
  assert.equal(r.brief.runNotes.broadeningAttempts, 0);
});

test("ambiguous request pauses, then resumes on the same thread with answers in state", async () => {
  let asked = 0;
  const structured = fakeStructured({
    assess_request: (msgs) => {
      const answered = msgs[1][1].includes("Clarifications so far");
      if (!answered) { asked++; return { isClear: false, role: "Engineer", location: "Texas", country: "us", seniority: null, workMode: "any", questions: ["Which kind of engineer?", "Whole state or a city?"], assumptions: [] }; }
      return { isClear: true, role: "Software Engineer", location: "Texas", country: "us", seniority: null, workMode: "any", questions: [], assumptions: [] };
    },
  });
  const { g, id } = run(makeDeps({ structured }), { request: { role: "Engineer", location: "Texas" } });
  const first = await step(g, { threadId: id, input: { request: { role: "Engineer", location: "Texas" } } });
  assert.equal(first.status, "interrupted");
  assert.equal(first.interrupt.questions.length, 2);
  const second = await step(g, { threadId: id, resume: ["Software", "whole state"] });
  assert.equal(second.status, "done");
  assert.equal(asked, 1);
  assert.deepEqual(second.brief.runNotes.clarifications.map((c) => c.answer), ["Software", "whole state"]);
  assert.equal(second.brief.request.role, "Software Engineer");
});

test("vague answers: asks again at most maxClarifyRounds then proceeds with assumptions", async () => {
  const structured = fakeStructured({
    assess_request: (msgs) => (msgs[1][1].includes("No more questions")
      ? { isClear: true, role: "Engineer", location: "Texas", country: "us", seniority: null, workMode: "any", questions: [], assumptions: ["assumed software"] }
      : { isClear: false, role: "Engineer", location: "Texas", country: "us", seniority: null, workMode: "any", questions: ["Which engineer?"], assumptions: [] }),
  });
  const { g, id } = run(makeDeps({ structured }));
  let r = await step(g, { threadId: id, input: { request: { role: "Engineer", location: "Texas" } } });
  let pauses = 0;
  while (r.status === "interrupted") { pauses++; r = await step(g, { threadId: id, resume: ["not sure"] }); }
  assert.equal(pauses, cfg.maxClarifyRounds);
  assert.equal(r.status, "done");
  assert.ok(r.brief.runNotes.assumptions.includes("assumed software"));
});

test("too few postings -> broadens exactly twice, then continues and says so", async () => {
  const windows = [];
  const client = fakeClient({ n: 2, onCall: (a) => windows.push(a.maxDaysOld) });
  const { g, id, input } = run(makeDeps({ client }));
  const r = await step(g, { threadId: id, input });
  assert.equal(r.status, "done");
  assert.equal(r.brief.runNotes.broadeningAttempts, 2);
  assert.ok(r.brief.runNotes.warnings.some((w) => w.includes("findings are thin")));
  assert.ok(Math.max(...windows) > 30);
});

test("jobs API failing does not crash; brief is produced with no-data caveat", async () => {
  const { g, id, input } = run(makeDeps({ client: fakeClient({ fail: true }) }));
  const r = await step(g, { threadId: id, input });
  assert.equal(r.status, "done");
  assert.equal(r.brief.metrics.demand.postings, 0);
  assert.ok(r.brief.runNotes.warnings.some((w) => w.includes("failed")));
  assert.equal(r.brief.recommendations.salaryBand, null);
});

test(">batchSize postings fan out into parallel batches and merge", async () => {
  const { g, id, input } = run(makeDeps({ client: fakeClient({ n: 35 }) }));
  const r = await step(g, { threadId: id, input });
  assert.ok(r.brief.runNotes.batches >= 2);
  assert.equal(r.brief.metrics.skills.top.find((s) => s.skill === "PostgreSQL").postings, r.brief.runNotes.postings.analysed);
});

test("confidence and counts are enforced in code, not trusted from the LLM", async () => {
  const { g, id, input } = run(makeDeps({ client: fakeClient({ n: 12 }) }));
  const r = await step(g, { threadId: id, input });
  for (const i of r.brief.insights) assert.ok(i.postingCount <= r.brief.runNotes.postings.analysed);
  const comp = r.brief.insights.find((i) => i.basis === "compensation");
  assert.ok(comp.postingCount <= r.brief.metrics.compensation.disclosedCount);
  assert.notEqual(comp.confidence, "High");
});

test("malformed brief from LLM falls back to a template instead of crashing", async () => {
  const structured = fakeStructured({ market_brief: () => { throw new Error("bad json"); } });
  const { g, id, input } = run(makeDeps({ structured }));
  const r = await step(g, { threadId: id, input });
  assert.equal(r.status, "done");
  assert.ok(r.brief.runNotes.warnings.some((w) => w.includes("template narrative")));
});

test("optional second pause: user edits the plan before fetching", async () => {
  const queried = [];
  const client = fakeClient({ onCall: (a) => queried.push(a.what) });
  const { g, id } = run(makeDeps({ client }));
  const first = await step(g, { threadId: id, input: { request: req, approvePlan: true } });
  assert.equal(first.status, "interrupted");
  assert.equal(first.interrupt.type, "approve_plan");
  const r = await step(g, { threadId: id, resume: { edits: { titleVariants: ["Reporting Analyst"] } } });
  assert.equal(r.status, "done");
  assert.ok(queried.every((q) => q === "Reporting Analyst"));
});

test("long-term memory: currency preference is remembered across runs", async () => {
  const deps = makeDeps();
  const g = buildGraph(deps);
  await step(g, { threadId: "a", input: { request: { ...req, currency: "USD" } }, userId: "u1" });
  const r = await step(g, { threadId: "b", input: { request: req }, userId: "u1" });
  assert.equal(r.brief.metrics.compensation.currency, "USD");
  assert.ok(r.brief.runNotes.assumptions.some((a) => a.includes("remembered")));
});

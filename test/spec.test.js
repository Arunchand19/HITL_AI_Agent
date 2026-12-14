import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGraph } from "../src/graph.js";
import { step } from "../src/runner.js";
import { createAdzunaClient, createSearchJobsTool } from "../src/tools/adzuna.js";
import { Outlook, Confidence } from "../src/schemas.js";
import { fakeClient, fakeStructured, makeDeps, cfg } from "./fakes.js";

const input = { request: { role: "Data Analyst", location: "Bangalore" } };
const res = (status, body = {}) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body });
const seq = (items) => async () => { const r = items.shift(); if (r instanceof Error) throw r; return r; };

test("Adzuna client: retries 429/5xx, fails fast on 401, gives up after timeouts", async () => {
  const mk = (items) => createAdzunaClient({ appId: "a", appKey: "b", baseDelayMs: 1, fetchImpl: seq(items) });
  assert.equal((await mk([res(429), res(503), res(200, { count: 1, results: [] })]).search({ country: "in", what: "x" })).count, 1);
  const items = [res(401), res(200)];
  await assert.rejects(mk(items).search({ country: "in", what: "x" }), /401/);
  assert.equal(items.length, 1, "401 must not be retried");
  await assert.rejects(mk([new Error("t"), new Error("t"), new Error("t")]).search({ country: "in", what: "x" }), /after 3 attempts/);
});

test("tool returns an error string (never throws) so the model can react", async () => {
  const tool = createSearchJobsTool(fakeClient({ fail: true }));
  const msg = await tool.invoke({ id: "1", name: "search_jobs", type: "tool_call", args: { country: "in", what: "x" } });
  assert.match(msg.content, /^ERROR/);
  assert.equal(msg.artifact.postings.length, 0);
});

test("450 postings (>200) are split into batches and merged without loss", async () => {
  const c = { ...cfg, batchSize: 100, maxToolCallsPerFetch: 12, maxToolTurns: 3 };
  const deps = { ...makeDeps({ client: fakeClient({ n: 450 }) }), cfg: c };
  const r = await step(buildGraph(deps), { threadId: "big", input });
  assert.ok(r.brief.runNotes.batches >= 2);
  assert.equal(r.brief.runNotes.postings.analysed, r.brief.metrics.demand.postings);
});

test("no salary data at all: no band, no crash, disclosure share is 0", async () => {
  const client = { async search() { return { count: 12, results: Array.from({ length: 12 }, (_, i) => ({ id: i, title: "Data Analyst", company: { display_name: "C" + i }, location: { display_name: "L" + i }, created: new Date().toISOString(), description: "SQL" })) }; } };
  const r = await step(buildGraph(makeDeps({ client })), { threadId: "nosal", input });
  assert.equal(r.brief.recommendations.salaryBand, null);
  assert.equal(r.brief.metrics.compensation.disclosedShare, 0);
});

test("hourly and predicted salaries: predicted excluded, hourly annualised", async () => {
  const mkJob = (i, min, max, pred) => ({ id: i, title: "Data Analyst", company: { display_name: "C" + i }, location: { display_name: "L" + i }, created: new Date().toISOString(), salary_min: min, salary_max: max, salary_is_predicted: pred, description: "SQL" });
  const jobs = [...Array.from({ length: 6 }, (_, i) => mkJob(i, 30, 40, "0")), ...Array.from({ length: 6 }, (_, i) => mkJob(100 + i, 90000, 100000, "1"))];
  const client = { async search() { return { count: 12, results: jobs }; } };
  const structured = fakeStructured({ assess_request: () => ({ isClear: true, role: "Data Analyst", location: "Austin", country: "us", seniority: null, workMode: "any", questions: [], assumptions: [] }) });
  const r = await step(buildGraph(makeDeps({ client, structured })), { threadId: "hr", input });
  const c = r.brief.metrics.compensation;
  assert.equal(c.disclosedCount, 6);
  assert.equal(c.predictedExcluded, 6);
  assert.equal(c.median, 72800);
  assert.equal(c.period, "annual");
});

test("brief has every section the spec requires, with valid enums", async () => {
  const r = await step(buildGraph(makeDeps()), { threadId: "shape", input });
  const b = r.brief;
  assert.ok(b.summary);
  assert.ok(b.insights.length && b.insights.every((i) => Confidence.safeParse(i.confidence).success && Number.isInteger(i.postingCount)));
  assert.ok(b.recommendations.suggestedTitle && "salaryBand" in b.recommendations && Array.isArray(b.recommendations.topSkills));
  assert.ok(Outlook.safeParse(b.hiringOutlook.rating).success && b.hiringOutlook.reason);
  assert.ok(b.runNotes && "clarifications" in b.runNotes && b.runNotes.postings.analysed >= 0 && Array.isArray(b.runNotes.assumptions));
  for (const h of ["## Summary", "## Insights", "## Recommendations", "## Hiring outlook", "## Run notes"]) assert.ok(r.markdown.includes(h), h);
  JSON.parse(JSON.stringify(b));
});

test("malformed batch extraction (LLM failure) doesn't kill the run", async () => {
  const structured = fakeStructured({ batch_extraction: () => { throw new Error("bad json"); } });
  const r = await step(buildGraph(makeDeps({ structured })), { threadId: "badbatch", input });
  assert.equal(r.status, "done");
  assert.ok(r.brief.runNotes.warnings.some((w) => /failed after retries/.test(w)));
  assert.ok(r.brief.metrics.demand.postings > 0);
});

test("invalid currency input (e.g. '30000') is ignored with a note, not used as a currency", async () => {
  const r = await step(buildGraph(makeDeps()), { threadId: "cur", input: { request: { role: "Data Analyst", location: "Bangalore", currency: "30000" } } });
  assert.equal(r.brief.metrics.compensation.currency, "INR");
  assert.ok(r.brief.runNotes.assumptions.some((a) => a.includes("Ignored invalid currency")));
});

test("user ids with dots/@ (e.g. an OS username or email) work with the memory store", async () => {
  const g = buildGraph(makeDeps());
  await step(g, { threadId: "u1", input: { request: { role: "Data Analyst", location: "Bangalore", currency: "USD" } }, userId: "first.last@example.com" });
  const r = await step(g, { threadId: "u2", input, userId: "first.last@example.com" });
  assert.equal(r.brief.metrics.compensation.currency, "USD");
});

import { test, before, after } from "node:test";
import http from "node:http";
import assert from "node:assert/strict";
import { z } from "zod";
import { config } from "../src/config.js";
import { createLLM } from "../src/llm.js";
import { createAgent, newThreadId, step } from "../src/runner.js";
import { startMockAdzuna, startMockAnthropic } from "./mockservers.js";

let llm, jobs, graph;
before(async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  llm = await startMockAnthropic();
  jobs = await startMockAdzuna();
  graph = await createAgent({ ...config, provider: "anthropic", model: "claude-sonnet-5-5", fallbackModel: null, llmBaseUrl: llm.url, adzunaBaseUrl: jobs.url, adzunaAppId: "id", adzunaAppKey: "key", minRelevantPostings: 20, batchSize: 40 });
});
after(() => { llm.close(); jobs.close(); });

test("REAL LangChain + Anthropic wire format + real Adzuna HTTP client: clear request end to end", async () => {
  const r = await step(graph, { threadId: newThreadId(), input: { request: { role: "Data Analyst", location: "Bangalore" } } });
  assert.equal(r.status, "done");
  const b = r.brief;
  assert.ok(b.runNotes.postings.analysed > 0);
  assert.ok(b.runNotes.batches >= 2, "parallel batches expected");
  assert.equal(b.metrics.compensation.currency, "INR");
  assert.ok(b.metrics.compensation.predictedExcluded > 0);
  assert.ok(b.metrics.compensation.disclosedCount > 0);
  const pg = b.metrics.skills.top.find((s) => s.skill === "PostgreSQL");
  assert.equal(pg.postings, b.metrics.skills.postingsWithExtraction);
  for (const i of b.insights) assert.notEqual(i.confidence === "High" && i.postingCount < 30, true);
  assert.ok(jobs.requests.some((x) => x.params.max_days_old === "30"), "plan window enforced on API calls");
  assert.ok(jobs.requests.every((x) => x.path.includes("/jobs/in/")));
  assert.ok(r.markdown.includes("## Hiring outlook"));
});

test("REAL stack: ambiguous request pauses and resumes", async () => {
  const id = newThreadId();
  const first = await step(graph, { threadId: id, input: { request: { role: "Engineer", location: "Texas" } } });
  assert.equal(first.status, "interrupted");
  assert.equal(first.interrupt.questions.length, 2);
  const second = await step(graph, { threadId: id, resume: ["Software", "whole state"] });
  assert.equal(second.status, "done");
  assert.ok(jobs.requests.some((x) => x.path.includes("/jobs/us/")));
  assert.equal(second.brief.runNotes.clarifications.length, 2);
});

test("requests sent to the model are well-formed", async () => {
  const structured = llm.requests.filter((r) => r.body.tools?.length === 1 && r.body.tools[0].name !== "search_jobs");
  assert.ok(structured.length > 0);
  for (const r of structured) assert.match(JSON.stringify(r.body.messages.at(-1)), /calling the .* tool/);
  for (const r of llm.requests) {
    assert.ok(r.headers.authorization === "Bearer test-key" || r.headers["x-api-key"] === "test-key");
    assert.ok(r.body.max_tokens >= 4096);
    assert.ok(Array.isArray(r.body.messages) && r.body.messages.length);
  }
  const fetchReq = llm.requests.find((r) => r.body.tools?.some((t) => t.name === "search_jobs") && !r.body.tool_choice);
  assert.ok(fetchReq.body.system);
  const tool = fetchReq.body.tools.find((t) => t.name === "search_jobs");
  assert.ok(tool.input_schema.properties.country.enum.includes("in"));
});

test("Groq uses its OpenAI-compatible endpoint and API key", async () => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(data) });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "test-groq-model",
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "call_test", type: "function", function: { name: "sample_output", arguments: JSON.stringify({ result: "ok" }) } }],
        },
        finish_reason: "tool_calls",
      }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const llm = await createLLM({
      provider: "groq",
      model: "test-groq-model",
      fallbackModel: null,
      llmApiKey: "test-groq-key",
      llmBaseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    });
    const result = await llm.structured("sample_output", z.object({ result: z.string() }), [["human", "test"]]);
    assert.deepEqual(result, { result: "ok" });
    assert.equal(requests[0].url, "/v1/chat/completions");
    assert.equal(requests[0].headers.authorization, "Bearer test-groq-key");
    assert.equal(requests[0].body.model, "test-groq-model");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

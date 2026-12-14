import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createAgent, newThreadId, step } from "../src/runner.js";

const RUNS = [
  { dir: "01_clear_data_analyst_bangalore", request: { role: "Data Analyst", location: "Bangalore" }, answers: [] },
  { dir: "02_ambiguous_engineer_texas", request: { role: "Engineer", location: "Texas" }, answers: ["Software engineer", "The whole state of Texas", "Any seniority"] },
];

const graph = await createAgent();
for (const run of RUNS) {
  const threadId = newThreadId();
  let r = await step(graph, { threadId, input: { request: run.request } });
  const asked = [];
  while (r.status === "interrupted") {
    const qs = r.interrupt.questions;
    const resume = qs.map((q) => { asked.push(q); return run.answers[asked.length - 1] ?? "not sure"; });
    r = await step(graph, { threadId, resume });
  }
  const dir = path.join("samples", run.dir);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "brief.json"), JSON.stringify(r.brief, null, 2));
  await writeFile(path.join(dir, "brief.md"), r.markdown);
  await writeFile(path.join(dir, "questions.json"), JSON.stringify(r.brief.runNotes.clarifications, null, 2));
  console.log(`✓ ${run.dir} (asked ${asked.length} question(s))`);
}

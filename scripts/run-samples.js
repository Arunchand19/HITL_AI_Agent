import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDemoAgent } from "../src/demo.js";
import { newThreadId, step } from "../src/runner.js";
import { renderMarkdown } from "../src/render.js";

const RUNS = [
  { dir: "01_clear_data_analyst_bangalore", request: { role: "Data Analyst", location: "Bangalore" }, answers: [] },
  { dir: "02_ambiguous_engineer_texas", request: { role: "Engineer", location: "Texas" }, answers: ["Software Engineer", "The whole state of Texas"] },
];

const graph = createDemoAgent();
for (const run of RUNS) {
  const threadId = newThreadId();
  let r = await step(graph, { threadId, input: { request: run.request } });
  const clarifications = [];
  while (r.status === "interrupted") {
    const resume = r.interrupt.questions.map((question) => {
      const answer = run.answers[clarifications.length] ?? "not sure";
      clarifications.push({ question, answer });
      return answer;
    });
    r = await step(graph, { threadId, resume });
  }
  const sampleNotice = "SAMPLE ONLY: generated offline with synthetic demo postings; not live job-market data.";
  r.brief.runNotes.warnings = [...new Set([...r.brief.runNotes.warnings, sampleNotice])];
  r.markdown = renderMarkdown(r.brief);
  const dir = path.join("samples", run.dir);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "brief.json"), JSON.stringify(r.brief, null, 2));
  await writeFile(path.join(dir, "brief.md"), r.markdown);
  await writeFile(path.join(dir, "questions.json"), JSON.stringify(clarifications, null, 2));
  console.log(`${run.dir}: asked ${clarifications.length} clarifying question(s)`);
}

#!/usr/bin/env node
import readline from "node:readline/promises";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createAgent, newThreadId, step } from "./runner.js";
import { config } from "./config.js";

const args = Object.fromEntries(
  process.argv.slice(2).map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]] : null)).filter(Boolean),
);

if (args.help) {
  console.log(`Usage: npm start -- [--role "Data Analyst"] [--location "Bangalore"] [--seniority senior] [--workMode remote] [--currency USD] [--approve-plan] [--out dir]`);
  process.exit(0);
}

const missing = [["ANTHROPIC_API_KEY or OPENAI_API_KEY", config.provider === "openai" ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY], ["ADZUNA_APP_ID", config.adzunaAppId], ["ADZUNA_APP_KEY", config.adzunaAppKey]].filter(([, v]) => !v).map(([k]) => k);
if (missing.length) {
  console.error(`Missing configuration: ${missing.join(", ")}. Copy .env.example to .env and fill it in.`);
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const lines = rl[Symbol.asyncIterator]();
const ask = async (q, d = "") => {
  process.stdout.write(`${q}${d ? ` [${d}]` : ""}: `);
  const { value, done } = await lines.next();
  if (done) return d;
  return String(value).trim() || d;
};

const request = {
  role: args.role || (await ask("Role")),
  location: args.location || (await ask("Location")),
  seniority: args.seniority || undefined,
  workMode: args.workMode || undefined,
  currency: args.currency || undefined,
};

const graph = await createAgent();
const threadId = newThreadId();
const onUpdate = (node) => console.log(`  · ${node}`);

console.log("\nRunning…");
let result = await step(graph, { threadId, input: { request, approvePlan: Boolean(args["approve-plan"]) }, userId: process.env.USER ?? "default", onUpdate });

while (result.status === "interrupted") {
  const { interrupt } = result;
  let resume;
  if (interrupt.type === "clarify") {
    console.log("\nI need a bit more information:");
    resume = [];
    for (const q of interrupt.questions) resume.push(await ask(`  ? ${q}\n    >`));
  } else if (interrupt.type === "approve_plan") {
    console.log("\nProposed search plan:\n" + JSON.stringify(interrupt.plan, null, 2));
    const a = await ask("Press Enter to approve, or type comma-separated job titles to search instead");
    resume = a || true;
  }
  result = await step(graph, { threadId, resume, onUpdate });
}
rl.close();

console.log("\n" + result.markdown);
const dir = path.resolve(args.out || path.join("outputs", `${new Date().toISOString().replace(/[:.]/g, "-")}-${request.role.replace(/\W+/g, "_")}`));
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, "brief.json"), JSON.stringify(result.brief, null, 2));
await writeFile(path.join(dir, "brief.md"), result.markdown);
await writeFile(path.join(dir, "questions.json"), JSON.stringify(result.brief.runNotes.clarifications, null, 2));
console.log(`Saved to ${dir}`);

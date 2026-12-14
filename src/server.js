import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgent, newThreadId, step } from "./runner.js";

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public")));

const demo = process.env.DEMO === "1";
if (!demo) {
  const llmKey = process.env.LLM_PROVIDER === "openai" ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
  const missing = [["LLM API key", llmKey], ["ADZUNA_APP_ID", process.env.ADZUNA_APP_ID], ["ADZUNA_APP_KEY", process.env.ADZUNA_APP_KEY]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.error(`Missing configuration: ${missing.join(", ")}`);
    process.exit(1);
  }
}
const graph = demo ? (await import("./demo.js")).createDemoAgent() : await createAgent();
if (demo) console.log("DEMO MODE: fake LLM + synthetic postings. Output is not real market data.");
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: e.message }); });
const out = ({ status, threadId, interrupt, brief, markdown }) => ({ status, threadId, interrupt, brief, markdown });

const hits = new Map();
const LIMIT = Number(process.env.RUNS_PER_HOUR_PER_IP ?? 10);
function rateLimit(req, res, next) {
  const now = Date.now();
  const recent = (hits.get(req.ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= LIMIT) return res.status(429).json({ error: `Rate limit: ${LIMIT} runs per hour per visitor` });
  recent.push(now);
  hits.set(req.ip, recent);
  next();
}

app.get("/healthz", (_req, res) => res.send("ok"));

app.post("/api/runs", rateLimit, wrap(async (req, res) => {
  const { role, location, seniority, workMode, currency, approvePlan } = req.body ?? {};
  if (!role?.trim() || !location?.trim()) return res.status(400).json({ error: "role and location are required" });
  const clean = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  res.json(out(await step(graph, {
    threadId: newThreadId(),
    input: { request: { role: role.trim(), location: location.trim(), seniority: clean(seniority), workMode: clean(workMode), currency: /^[A-Za-z]{3}$/.test(clean(currency) ?? "") ? clean(currency).toUpperCase() : undefined }, approvePlan: Boolean(approvePlan) },
    userId: "web",
  })));
}));

app.post("/api/runs/:threadId/resume", wrap(async (req, res) => {
  res.json(out(await step(graph, { threadId: req.params.threadId, resume: req.body?.value })));
}));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Talent Market Scout UI → http://localhost:${port}`));

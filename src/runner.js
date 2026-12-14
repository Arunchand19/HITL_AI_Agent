import { randomUUID } from "node:crypto";
import { setMaxListeners } from "node:events";
import { Command } from "@langchain/langgraph";
import { buildGraph } from "./graph.js";
import { createLLM } from "./llm.js";
import { createAdzunaClient, createSearchJobsTool } from "./tools/adzuna.js";
import { fxRate } from "./fx.js";
import { config } from "./config.js";

export async function createAgent(cfg = config) {
  const llm = await createLLM(cfg);
  const searchTool = createSearchJobsTool(createAdzunaClient({ appId: cfg.adzunaAppId, appKey: cfg.adzunaAppKey, baseUrl: cfg.adzunaBaseUrl }));
  return buildGraph({ cfg, structured: llm.structured, toolModel: llm.toolModel, searchTool, fxRate });
}

export async function step(graph, { threadId, input, resume, userId = "default", onUpdate }) {
  const runCfg = { configurable: { thread_id: threadId } };
  const payload = resume !== undefined ? new Command({ resume }) : { ...input, userId };
  const stream = await graph.stream(payload, { ...runCfg, streamMode: "updates" });
  for await (const chunk of stream) {
    for (const node of Object.keys(chunk)) if (node !== "__interrupt__") onUpdate?.(node, chunk[node]);
  }
  const snap = await graph.getState(runCfg);
  const pending = snap.tasks.flatMap((t) => t.interrupts ?? []);
  if (pending.length) return { status: "interrupted", threadId, interrupt: pending[0].value };
  return { status: "done", threadId, brief: snap.values.brief, markdown: snap.values.markdown, state: snap.values };
}

export const newThreadId = () => randomUUID();

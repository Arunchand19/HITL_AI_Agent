import { AIMessage } from "@langchain/core/messages";
import { createSearchJobsTool } from "../src/tools/adzuna.js";
import { config } from "../src/config.js";

export const cfg = { ...config, minRelevantPostings: 5, batchSize: 10 };

export function rawJob(i, over = {}) {
  return {
    id: String(1000 + i),
    title: over.title ?? "Data Analyst",
    company: { display_name: over.company ?? `Company ${i % 7}` },
    location: { display_name: over.location ?? `Bangalore ${i}` },
    created: new Date(Date.now() - (i % 20) * 864e5).toISOString(),
    salary_min: over.min ?? (i % 2 ? 600000 + i * 1000 : null),
    salary_max: over.max ?? (i % 2 ? 900000 + i * 1000 : null),
    salary_is_predicted: over.predicted ?? "0",
    description: "We need SQL, Postgres and Power BI.",
    redirect_url: `https://x/${i}`,
  };
}

export function fakeClient({ n = 12, fail = false, onCall } = {}) {
  return {
    async search(args) {
      onCall?.(args);
      if (fail) throw new Error("Adzuna HTTP 429");
      const total = typeof n === "function" ? n(args) : n;
      const start = ((args.page ?? 1) - 1) * 50;
      return { count: total, results: Array.from({ length: Math.max(0, Math.min(50, total - start)) }, (_, k) => rawJob(start + k)) };
    },
  };
}

export function fakeToolModel() {
  return {
    bindTools: undefined,
    invoke: async (messages) => {
      const sawTool = messages.some((m) => m._getType?.() === "tool");
      if (sawTool) return new AIMessage("done");
      const plan = JSON.parse(messages.at(-1).content.match(/Plan: (\{.*\})/)[1]);
      return new AIMessage({
        content: "",
        tool_calls: [
          ...plan.titleVariants.slice(0, 2).map((v, i) => ({ id: `c${i}`, name: "search_jobs", args: { country: plan.country, what: v, where: plan.where } })),
          ...[2, 3, 4, 5, 6].map((page) => ({ id: `p${page}`, name: "search_jobs", args: { country: plan.country, what: plan.titleVariants[0], where: plan.where, page } })),
        ],
      });
    },
  };
}

export function fakeStructured(overrides = {}) {
  const calls = [];
  const fn = async (name, schema, messages) => {
    calls.push({ name, messages });
    if (overrides[name]) return overrides[name](messages, calls);
    switch (name) {
      case "assess_request":
        return { isClear: true, role: "Data Analyst", location: "Bangalore", country: "in", seniority: null, workMode: "any", questions: [], assumptions: [] };
      case "search_plan":
        return { titleVariants: ["Data Analyst", "Business Analyst"], where: "Bangalore", country: "in", maxDaysOld: 30, targetPostings: 100, rationale: "t" };
      case "batch_extraction": {
        const ids = [...messages[1][1].matchAll(/id=(\S+)/g)].map((m) => m[1]);
        return { items: ids.map((id) => ({ id, relevant: true, skills: ["Postgres", "PostgreSQL", "SQL", "Power BI"], payPeriod: "unknown" })) };
      }
      case "market_brief":
        return {
          summary: "A busy market.",
          insights: [
            { statement: "Strong demand.", basis: "demand", postingCount: 9999, confidence: "High", justification: "many" },
            { statement: "Pay is ~X.", basis: "compensation", postingCount: 500, confidence: "High", justification: "lots" },
          ],
          suggestedTitle: "Data Analyst",
          outlook: { rating: "Competitive", reason: "Many employers." },
        };
    }
    throw new Error("unexpected " + name);
  };
  fn.calls = calls;
  return fn;
}

export function makeDeps({ structured = fakeStructured(), client = fakeClient(), fx } = {}) {
  return {
    cfg,
    structured,
    toolModel: () => fakeToolModel(),
    searchTool: createSearchJobsTool(client),
    fxRate: fx ?? (async () => 0.012),
  };
}

import { buildGraph } from "./graph.js";
import { createSearchJobsTool } from "./tools/adzuna.js";
import { cfg as testCfg, rawJob, fakeStructured, fakeToolModel } from "../test/fakes.js";

const base = fakeStructured({
  assess_request: (msgs) => {
    const human = msgs[1][1];
    const req = JSON.parse(human.match(/Request: (\{.*\})/)[1]);
    const vague = /^(engineer|manager|developer|analyst)$/i.test(req.role.trim()) && !human.includes("Clarifications so far");
    return vague
      ? { isClear: false, role: req.role, location: req.location, country: "us", seniority: null, workMode: "any", assumptions: [], questions: [`Which kind of ${req.role.toLowerCase()} (e.g. software, civil, mechanical)?`, `Should "${req.location}" mean the whole region or one city?`] }
      : { isClear: true, role: human.includes("Clarifications so far") ? (human.match(/A: ([^\n]*)/)?.[1] || req.role) : req.role, location: req.location, country: /texas/i.test(req.location) ? "us" : "in", seniority: null, workMode: "any", questions: [], assumptions: ["DEMO MODE: synthetic postings; results are illustrative only."] };
  },
  search_plan: (msgs) => {
    const req = JSON.parse(msgs[1][1].match(/Request: (\{.*\})/)[1]);
    return { titleVariants: [req.role], where: req.location, country: req.country, maxDaysOld: 30, targetPostings: 100, rationale: "demo" };
  },
  market_brief: () => ({
    summary: "[DEMO - synthetic data, not a real market] Plenty of synthetic postings from a handful of fictional employers.",
    insights: [
      { statement: "Demand looks steady across the synthetic postings.", basis: "demand", postingCount: 999, confidence: "High", justification: "demo" },
      { statement: "Roughly half of the synthetic postings disclose pay.", basis: "compensation", postingCount: 999, confidence: "High", justification: "demo" },
    ],
    suggestedTitle: "Demo Role",
    outlook: { rating: "Competitive", reason: "Demo mode: placeholder reasoning." },
  }),
});

export function createDemoAgent() {
  const client = {
    async search(args) {
      const start = ((args.page ?? 1) - 1) * 50;
      const n = Math.max(0, Math.min(50, 60 - start));
      return { count: 60, results: Array.from({ length: n }, (_, k) => rawJob(start + k, { title: args.what, location: args.where ?? "Demo City" })) };
    },
  };
  return buildGraph({
    cfg: { ...testCfg, minRelevantPostings: 5 },
    structured: base,
    toolModel: () => fakeToolModel(),
    searchTool: createSearchJobsTool(client),
    fxRate: async () => 1,
  });
}

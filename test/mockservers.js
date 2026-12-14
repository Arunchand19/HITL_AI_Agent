import http from "node:http";

const json = (res, code, body, headers = {}) => {
  res.writeHead(code, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => r(d)); });
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`)));

const textOf = (m) => (typeof m.content === "string" ? m.content : m.content.map((b) => b.text ?? JSON.stringify(b.content ?? "")).join("\n"));

function structuredAnswer(name, body) {
  const last = textOf(body.messages.at(-1));
  const all = body.messages.map(textOf).join("\n");
  if (name === "assess_request") {
    const role = /Request: (\{.*\})/.exec(all);
    const req = role ? JSON.parse(role[1]) : {};
    const answered = all.includes("Clarifications so far");
    if (/^engineer$/i.test(req.role ?? "") && !answered) {
      return { isClear: false, role: "Engineer", location: req.location, country: "us", seniority: null, workMode: "any", questions: ["Which kind of engineer?", "Whole state or a city?"], assumptions: [] };
    }
    return { isClear: true, role: answered ? "Software Engineer" : req.role, location: req.location, country: /texas/i.test(req.location ?? "") ? "us" : "in", seniority: null, workMode: "any", questions: [], assumptions: [] };
  }
  if (name === "search_plan") {
    const req = JSON.parse(/Request: (\{.*\})/.exec(all)[1]);
    return { titleVariants: [req.role, `Senior ${req.role}`], where: req.location, country: req.country, maxDaysOld: 30, targetPostings: 100, rationale: "mock" };
  }
  if (name === "batch_extraction") {
    const ids = [...all.matchAll(/id=(\S+)/g)].map((m) => m[1]);
    return { items: ids.map((id, i) => ({ id, relevant: i % 17 !== 0, skills: ["Postgres", "PostgreSQL", "Power BI", i % 2 ? "Excel" : "Tableau"], payPeriod: "unknown" })) };
  }
  if (name === "market_brief") {
    return {
      summary: "Mock summary.",
      insights: [
        { statement: "Demand insight", basis: "demand", postingCount: 5000, confidence: "High", justification: "j" },
        { statement: "Pay insight", basis: "compensation", postingCount: 5000, confidence: "High", justification: "j" },
        { statement: "Skills insight", basis: "skills", postingCount: 5000, confidence: "High", justification: "j" },
      ],
      suggestedTitle: "Data Analyst",
      outlook: { rating: "Competitive", reason: "Mock reason." },
    };
  }
  throw new Error("mock: unknown structured name " + name);
}

export async function startMockAnthropic() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const body = JSON.parse((await readBody(req)) || "{}");
    requests.push({ url: req.url, headers: req.headers, body });
    if (!req.url.startsWith("/v1/messages")) return json(res, 404, { error: "nope" });
    const base = { id: "msg_1", type: "message", role: "assistant", model: body.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } };
    const nonSearch = (body.tools ?? []).filter((t) => t.name !== "search_jobs");
    const forced = body.tool_choice?.type === "tool" ? body.tool_choice.name : nonSearch.length === 1 && !(body.tools ?? []).some((t) => t.name === "search_jobs") ? nonSearch[0].name : null;
    if (forced) {
      return json(res, 200, { ...base, stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_" + requests.length, name: forced, input: structuredAnswer(forced, body) }] });
    }
    const sawResult = JSON.stringify(body.messages).includes("tool_result");
    if (sawResult) return json(res, 200, { ...base, stop_reason: "end_turn", content: [{ type: "text", text: "Retrieval complete." }] });
    const human = textOf(body.messages.at(-1));
    const plan = JSON.parse(/Plan: (\{.*\})/.exec(human)[1]);
    const calls = [
      ...plan.titleVariants.slice(0, 2).map((v, i) => ({ type: "tool_use", id: `toolu_a${i}`, name: "search_jobs", input: { country: plan.country, what: v, where: plan.where } })),
      { type: "tool_use", id: "toolu_p2", name: "search_jobs", input: { country: plan.country, what: plan.titleVariants[0], where: plan.where, page: 2 } },
    ];
    return json(res, 200, { ...base, stop_reason: "tool_use", content: [{ type: "text", text: "Searching." }, ...calls] });
  });
  const url = await listen(server);
  return { url, requests, close: () => server.close() };
}

export async function startMockAdzuna({ total = 90, fail429Once = true, titleFor = (i, what) => (i % 3 === 0 ? `Senior ${what}` : what) } = {}) {
  const requests = [];
  let failed = !fail429Once;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    requests.push({ path: url.pathname, params: Object.fromEntries(url.searchParams) });
    if (!failed) { failed = true; return json(res, 429, { error: "rate" }, { "retry-after": "0" }); }
    const m = /^\/v1\/api\/jobs\/(\w+)\/search\/(\d+)$/.exec(url.pathname);
    if (!m) return json(res, 404, {});
    if (url.searchParams.get("app_id") !== "id" || url.searchParams.get("app_key") !== "key") return json(res, 401, {});
    const page = +m[2];
    const what = url.searchParams.get("what");
    const start = (page - 1) * 50;
    const n = Math.max(0, Math.min(50, total - start));
    const results = Array.from({ length: n }, (_, k) => {
      const i = start + k;
      return {
        id: `${what.replace(/\s+/g, "_")}-${i}`,
        title: titleFor(i, what),
        company: { display_name: `Employer ${i % 13}` },
        location: { display_name: `Area ${i}` },
        created: new Date(Date.now() - (i % 25) * 864e5).toISOString(),
        salary_min: i % 3 === 0 ? 600000 + i * 1000 : null,
        salary_max: i % 3 === 0 ? 800000 + i * 1000 : null,
        salary_is_predicted: i % 6 === 0 ? "1" : "0",
        description: "<b>SQL</b> Postgres and Power BI required. Excel a plus.",
        redirect_url: "https://example.com/" + i,
      };
    });
    json(res, 200, { count: total, results });
  });
  const url = await listen(server);
  return { url, requests, close: () => server.close() };
}

import { interrupt, Send } from "@langchain/langgraph";
import { HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import { ADZUNA_COUNTRIES, BatchExtraction, BriefDraft, RequestAssessment, SearchPlan } from "./schemas.js";
import { ASSESS_SYSTEM, BATCH_SYSTEM, FETCH_SYSTEM, PLAN_SYSTEM, briefSystem } from "./prompts.js";
import { computeStats, confidenceCap, heuristicOutlook, minConfidence, relevantPostings } from "./analysis/stats.js";
import { currencyForCountry } from "./tools/adzuna.js";
import { renderMarkdown } from "./render.js";

const clamp = (n, lo, hi, d) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d);
const SENIORITY_WORDS = /\b(senior|sr\.?|junior|jr\.?|lead|principal|staff|associate|entry[- ]level|mid[- ]level)\b/gi;
const stripSeniority = (t) => t.replace(SENIORITY_WORDS, "").replace(/\s+/g, " ").trim();
const prefsNamespace = (userId) => ["prefs", String(userId ?? "default").replace(/[^A-Za-z0-9_-]/g, "_")];
const uniq = (arr) => [...new Set(arr.filter(Boolean))];

function parseAnswers(value, n) {
  const raw = Array.isArray(value) ? value : Array.isArray(value?.answers) ? value.answers : [value];
  const out = raw.map((a) => (a == null ? "" : String(a).trim()));
  while (out.length < n) out.push("");
  return out.slice(0, n);
}

export function createNodes(deps) {
  const { cfg } = deps;

  async function intake(state, runCfg) {
    const request = { ...state.request };
    const assumptions = [];
    if (request.currency && !/^[A-Za-z]{3}$/.test(String(request.currency).trim())) {
      assumptions.push(`Ignored invalid currency "${request.currency}" (expected a 3-letter code like USD); pay is reported in the market's currency.`);
      delete request.currency;
    } else if (request.currency) request.currency = String(request.currency).trim().toUpperCase();
    if (!request.currency && runCfg?.store) {
      const prefs = (await runCfg.store.get(prefsNamespace(state.userId), "profile"))?.value;
      if (prefs?.currency) {
        request.currency = prefs.currency;
        assumptions.push(`Reporting pay in ${prefs.currency}, remembered from a previous run (long-term memory).`);
      }
    }
    return { request, assumptions };
  }

  async function assess(state) {
    const forced = state.clarifyRounds >= cfg.maxClarifyRounds;
    const qa = state.clarifications.map((c) => `Q: ${c.question}\nA: ${c.answer || "(no answer)"}`).join("\n");
    const human =
      `Request: ${JSON.stringify(state.request)}\n` +
      (qa ? `\nClarifications so far:\n${qa}\n` : "") +
      (forced ? "\nNo more questions may be asked: set isClear=true, questions=[], and record assumptions for anything still vague." : "");

    let a;
    const warnings = [];
    try {
      a = await deps.structured("assess_request", RequestAssessment, [["system", ASSESS_SYSTEM], ["human", human]]);
    } catch (e) {
      warnings.push(`Request assessment failed (${e.message}); used the request exactly as given.`);
      a = { isClear: true, role: state.request.role, location: state.request.location, country: state.request.country ?? "unknown", seniority: state.request.seniority ?? null, workMode: state.request.workMode ?? "any", questions: [], assumptions: [] };
    }

    let country = String(a.country).toLowerCase();
    if (!ADZUNA_COUNTRIES.includes(country)) country = "unknown";
    const assumptions = [...a.assumptions];
    let questions = [];
    if (!forced && (!a.isClear || country === "unknown")) {
      questions = a.questions.slice(0, 3);
      if (!questions.length) questions = [`Which country is "${a.location}" in?`];
    }
    if (!questions.length && country === "unknown") {
      country = cfg.defaultCountry;
      assumptions.push(`Could not determine the country for "${a.location}"; assumed '${country}'.`);
    }
    if (forced && !a.isClear) assumptions.push("The request stayed vague after clarification; proceeded with the interpretation above.");

    return {
      request: { ...state.request, role: a.role, location: a.location, country, seniority: a.seniority, workMode: a.workMode },
      pendingQuestions: questions,
      assumptions,
      warnings,
    };
  }

  function clarify(state) {
    const questions = state.pendingQuestions;
    const answers = interrupt({ type: "clarify", round: state.clarifyRounds + 1, questions });
    const parsed = parseAnswers(answers, questions.length);
    return {
      clarifications: questions.map((question, i) => ({ question, answer: parsed[i] })),
      clarifyRounds: state.clarifyRounds + 1,
      pendingQuestions: [],
    };
  }

  async function plan(state) {
    const r = state.request;
    const qa = state.clarifications.map((c) => `${c.question} -> ${c.answer}`).join("; ");
    let p;
    const warnings = [];
    try {
      p = await deps.structured("search_plan", SearchPlan, [["system", PLAN_SYSTEM], ["human", `Request: ${JSON.stringify(r)}\nClarifications: ${qa || "none"}`]]);
    } catch (e) {
      warnings.push(`Planning failed (${e.message}); used a default plan.`);
      p = { titleVariants: [r.role], where: r.location, country: r.country, maxDaysOld: 30, targetPostings: 100, rationale: "default" };
    }
    const titleVariants = uniq([[r.seniority, r.role].filter(Boolean).join(" "), r.role, ...p.titleVariants]).slice(0, 5);
    return {
      plan: {
        titleVariants,
        where: p.where || r.location,
        country: r.country,
        maxDaysOld: clamp(p.maxDaysOld, 7, 90, 30),
        targetPostings: clamp(p.targetPostings, 20, 300, 100),
        distanceKm: null,
      },
      warnings,
    };
  }

  function approvePlan(state) {
    const decision = interrupt({ type: "approve_plan", plan: state.plan });
    if (decision === true || decision == null) return {};
    if (typeof decision === "string") {
      if (/^(y|yes|ok|okay|approve|approved|go|looks good)\b/i.test(decision.trim()) || !decision.trim()) return {};
      return { plan: { ...state.plan, titleVariants: uniq(decision.split(",").map((s) => s.trim())).slice(0, 5) }, assumptions: ["User edited the search titles before fetching."] };
    }
    if (decision.approve === false && !decision.edits) return {};
    const e = decision.edits ?? decision;
    const edited = { ...state.plan };
    if (Array.isArray(e.titleVariants) && e.titleVariants.length) edited.titleVariants = uniq(e.titleVariants).slice(0, 5);
    if (e.where) edited.where = String(e.where);
    if (e.maxDaysOld) edited.maxDaysOld = clamp(+e.maxDaysOld, 1, 365, edited.maxDaysOld);
    if (e.targetPostings) edited.targetPostings = clamp(+e.targetPostings, 10, 500, edited.targetPostings);
    return { plan: edited, assumptions: ["User edited the search plan before fetching."] };
  }

  async function fetchPostings(state) {
    const p = state.plan;
    const model = deps.toolModel([deps.searchTool]);
    const have = relevantPostings(state.postings, p.titleVariants).length;
    const messages = [
      new SystemMessage(FETCH_SYSTEM + `\nCall budget for this step: ${cfg.maxToolCallsPerFetch} tool calls.`),
      new HumanMessage(
        `Plan: ${JSON.stringify({ ...p, pages: Math.ceil(p.targetPostings / 50) })}\n` +
          (state.retries > 0 ? `This is retry #${state.retries} with a broadened plan. Relevant postings so far: ${have}.` : "First attempt."),
      ),
    ];

    const found = [];
    const log = [];
    const warnings = [];
    const seenCalls = new Set();
    let calls = 0;

    const runCall = async (tc) => {
      const args = { ...tc.args, country: p.country, maxDaysOld: p.maxDaysOld, ...(p.distanceKm ? { distanceKm: p.distanceKm } : {}) };
      const key = JSON.stringify(args);
      if (seenCalls.has(key)) return { text: "Duplicate call skipped.", skipped: true };
      seenCalls.add(key);
      calls++;
      const msg = await deps.searchTool.invoke({ ...tc, args, type: "tool_call" });
      const art = msg.artifact ?? { postings: [], meta: { query: args, returned: 0, error: "no artifact" } };
      found.push(...art.postings);
      log.push({ attempt: state.retries, ...art.meta });
      return { msg };
    };

    let turn = 0;
    try {
      for (; turn < cfg.maxToolTurns && calls < cfg.maxToolCallsPerFetch; turn++) {
        const ai = await model.invoke(messages);
        messages.push(ai);
        if (!ai.tool_calls?.length) break;
        for (const tc of ai.tool_calls) {
          if (calls >= cfg.maxToolCallsPerFetch) {
            messages.push(new ToolMessage({ tool_call_id: tc.id, content: "Call budget exhausted." }));
            continue;
          }
          const r = await runCall(tc);
          messages.push(r.msg ?? new ToolMessage({ tool_call_id: tc.id, content: r.text }));
        }
      }
    } catch (e) {
      warnings.push(`Tool-calling loop failed: ${e.message}`);
    }

    if (calls === 0) {
      warnings.push("The model made no search calls; ran the search plan directly.");
      for (const v of p.titleVariants.slice(0, 3)) {
        await runCall({ id: `fallback-${v}`, name: "search_jobs", args: { what: v, where: p.where, maxDaysOld: p.maxDaysOld, distanceKm: p.distanceKm ?? undefined } });
      }
    }
    const errs = log.filter((l) => l.error);
    if (errs.length) warnings.push(`${errs.length} jobs-API call(s) failed (${uniq(errs.map((e) => e.error)).join("; ")}).`);
    return { postings: found, searchLog: log, warnings };
  }

  const attemptEntries = (state) => state.searchLog.filter((l) => l.attempt === state.retries);

  function routeAfterFetch(state) {
    const relevant = relevantPostings(state.postings, state.plan.titleVariants);
    const entries = attemptEntries(state);
    const apiDown = entries.length > 0 && entries.every((e) => e.error);
    if (relevant.length < cfg.minRelevantPostings && state.retries < cfg.maxBroadenRetries && !apiDown) return "broaden";
    if (!relevant.length) return "merge";
    const batches = [];
    for (let i = 0; i < relevant.length; i += cfg.batchSize) batches.push(relevant.slice(i, i + cfg.batchSize));
    return batches.map((batch, batchIndex) => new Send("analyseBatch", { batch, batchIndex, totalBatches: batches.length, role: state.request.role }));
  }

  function broaden(state) {
    const level = state.retries + 1;
    const p = state.plan;
    const next = { ...p };
    const notes = [];
    next.titleVariants = uniq([...p.titleVariants, ...p.titleVariants.map(stripSeniority)]).slice(0, 6);
    if (level === 1) {
      next.maxDaysOld = Math.min(90, Math.max(p.maxDaysOld * 2, 60));
      next.distanceKm = 50;
      notes.push(`Only a few postings found, so broadening (attempt 1): window ${p.maxDaysOld}→${next.maxDaysOld} days, radius 50 km, seniority words dropped from titles.`);
    } else {
      next.maxDaysOld = 180;
      next.distanceKm = 100;
      const parts = p.where.split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1) next.where = parts.at(-1);
      notes.push(`Still too few postings, broadening (attempt 2): window ${next.maxDaysOld} days, radius 100 km, location "${p.where}"→"${next.where}". Results beyond the first window are older and may overstate demand.`);
    }
    return { plan: next, retries: level, assumptions: notes };
  }

  async function analyseBatch({ batch, batchIndex, totalBatches, role }) {
    const listing = batch.map((p) => `id=${p.id} | title=${p.title} | company=${p.company} | text=${p.description}`).join("\n");
    try {
      const out = await deps.structured("batch_extraction", BatchExtraction, [
        ["system", BATCH_SYSTEM],
        ["human", `Target role: ${role}\nBatch ${batchIndex + 1}/${totalBatches}, ${batch.length} postings:\n${listing}`],
      ]);
      const valid = new Set(batch.map((p) => String(p.id)));
      const seen = new Set();
      const items = out.items.filter((i) => valid.has(String(i.id)) && !seen.has(String(i.id)) && seen.add(String(i.id)));
      const missing = batch.length - items.length;
      return {
        batchResults: [{ batchIndex, ok: true, items }],
        warnings: missing > 0 ? [`Batch ${batchIndex + 1}: the model skipped ${missing} of ${batch.length} postings; they were kept without skill data.`] : [],
      };
    } catch (e) {
      return { batchResults: [{ batchIndex, ok: false, items: [] }], warnings: [`Batch ${batchIndex + 1}/${totalBatches} failed after retries (${e.message}); its postings count toward demand and pay but not skills.`] };
    }
  }

  async function merge(state) {
    const marketCurrency = currencyForCountry(state.plan.country);
    const stats = computeStats({ postings: state.postings, batchResults: state.batchResults, plan: state.plan, currency: marketCurrency });
    const assumptions = [];
    const warnings = [];
    const want = state.request.currency?.toUpperCase();
    if (want && want !== marketCurrency && stats.compensation.disclosedCount) {
      try {
        const rate = await deps.fxRate(marketCurrency, want);
        const c = stats.compensation;
        for (const k of ["median", "p25", "p75", "min", "max"]) if (c[k] != null) c[k] = Math.round(c[k] * rate);
        c.currency = want;
        assumptions.push(`Pay converted ${marketCurrency}→${want} at ${rate.toFixed(4)} (today's rate); postings are advertised in ${marketCurrency}.`);
      } catch (e) {
        warnings.push(`Could not convert pay to ${want} (${e.message}); reported in ${marketCurrency}.`);
      }
    } else if (want && want !== marketCurrency) {
      assumptions.push(`Requested currency ${want} ignored: no salary data to convert (market currency is ${marketCurrency}).`);
    }
    if (stats.analysed < cfg.minRelevantPostings) {
      warnings.push(`Only ${stats.analysed} relevant postings after ${state.retries} broadening attempt(s) (target ≥ ${cfg.minRelevantPostings}); findings are thin.`);
    }
    if (stats.failedBatches) warnings.push(`${stats.failedBatches} analysis batch(es) failed; skill shares use the postings that were analysed.`);
    return { stats, assumptions, warnings };
  }

  function fallbackDraft(state) {
    const { demand, compensation: c, skills } = state.stats;
    const insights = [{ statement: `${demand.postings} relevant postings from ${demand.employersCount} employers; ${Math.round((demand.shareLast30Days ?? 0) * 100)}% posted in the last 30 days.`, basis: "demand", postingCount: demand.postings, confidence: "High", justification: "Direct count of postings." }];
    if (c.disclosedCount >= cfg.minSalarySample) insights.push({ statement: `Disclosed pay has a median of ${c.median} ${c.currency}/year (middle 50%: ${c.p25}–${c.p75}).`, basis: "compensation", postingCount: c.disclosedCount, confidence: "High", justification: "Computed from disclosed salaries." });
    if (skills.top.length) insights.push({ statement: `Most requested skills: ${skills.top.slice(0, 5).map((s) => s.skill).join(", ")}.`, basis: "skills", postingCount: skills.postingsWithExtraction, confidence: "High", justification: "Counted once per posting." });
    const o = heuristicOutlook(state.stats);
    return { summary: `${demand.postings} relevant postings were found for ${state.request.role} in ${state.request.location}. (Narrative generated without the LLM; see metrics.)`, insights, suggestedTitle: state.request.role, outlook: o };
  }

  async function brief(state) {
    const { stats, request } = state;
    const warnings = [];
    let draft;
    if (stats.analysed === 0) {
      draft = {
        summary: `No relevant job postings were found for ${request.role} in ${request.location}, so no market conclusions can be drawn.`,
        insights: [{ statement: "No relevant postings found after the search and broadening attempts.", basis: "demand", postingCount: 0, confidence: "Low", justification: "Zero postings." }],
        suggestedTitle: request.role,
        outlook: heuristicOutlook(stats),
      };
    } else {
      try {
        const facts = { request, clarifications: state.clarifications, stats, warnings: [...state.warnings, ...state.assumptions].slice(-12) };
        draft = await deps.structured("market_brief", BriefDraft, [["system", briefSystem(cfg.confidence)], ["human", `COMPUTED FACTS (JSON):\n${JSON.stringify(facts)}`]]);
      } catch (e) {
        warnings.push(`Brief writing failed (${e.message}); used a template narrative.`);
        draft = fallbackDraft(state);
      }
    }

    const base = { demand: stats.analysed, skills: stats.skills.postingsWithExtraction || stats.analysed, compensation: stats.compensation.disclosedCount, other: stats.analysed };
    const insights = draft.insights
      .map((i) => {
        const n = Math.min(Math.max(0, i.postingCount | 0), base[i.basis]);
        let cap = confidenceCap(n, cfg.confidence);
        if (i.basis === "compensation" && stats.compensation.disclosedShare < 0.2) cap = minConfidence(cap, "Medium");
        return { statement: i.statement, basis: i.basis, postingCount: n, confidence: minConfidence(i.confidence, cap), justification: i.justification };
      })
      .filter((i) => i.postingCount > 0 || stats.analysed === 0);
    if (!insights.length) insights.push(...fallbackDraft(state).insights);

    const c = stats.compensation;
    const clean = (arr) => uniq(arr);
    const final = {
      request: state.request,
      summary: draft.summary,
      insights,
      recommendations: {
        suggestedTitle: draft.suggestedTitle,
        salaryBand: c.disclosedCount >= cfg.minSalarySample ? { currency: c.currency, period: c.period, low: c.p25, median: c.median, high: c.p75, basedOnPostings: c.disclosedCount } : null,
        topSkills: stats.skills.top.slice(0, 8).map(({ skill, postings, share }) => ({ skill, postings, share })),
      },
      hiringOutlook: draft.outlook,
      metrics: { demand: stats.demand, compensation: c, skills: stats.skills },
      runNotes: {
        clarifications: state.clarifications,
        postings: { fetchedUnique: stats.fetchedUnique, titleRelevant: stats.titleRelevant, analysed: stats.analysed, llmRejected: stats.llmRejected },
        batches: state.batchResults.length,
        searchCalls: state.searchLog.length,
        broadeningAttempts: state.retries,
        assumptions: clean(state.assumptions),
        warnings: clean([...state.warnings, ...warnings]),
      },
      generatedAt: new Date().toISOString(),
    };
    return { brief: final, warnings };
  }

  async function finalize(state, runCfg) {
    if (runCfg?.store && state.request.currency) {
      await runCfg.store.put(prefsNamespace(state.userId), "profile", { currency: state.request.currency.toUpperCase() });
    }
    return { markdown: renderMarkdown(state.brief) };
  }

  return { intake, assess, clarify, plan, approvePlan, fetchPostings, routeAfterFetch, broaden, analyseBatch, merge, brief, finalize };
}

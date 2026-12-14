import { canonicalSkill } from "./skills.js";

export const normText = (s) =>
  (s ?? "").toLowerCase().replace(/[^a-z0-9+#\s]/g, " ").replace(/\s+/g, " ").trim();

export const postingKey = (p) => `${normText(p.title)}|${normText(p.company)}|${normText(p.location)}`;

export function mergePostings(existing = [], incoming = []) {
  const map = new Map();
  for (const p of [...existing, ...incoming]) if (!map.has(postingKey(p))) map.set(postingKey(p), p);
  return [...map.values()];
}

const SENIORITY = new Set(["senior", "sr", "junior", "jr", "lead", "principal", "staff", "associate", "intern", "entry", "mid", "level", "fresher", "trainee", "ii", "iii", "i"]);
const stem = (t) => t.replace(/ies$/, "y").replace(/s$/, "");
const coreTokens = (s) => normText(s).split(" ").filter((t) => t && !SENIORITY.has(t)).map(stem);

export function isTitleRelevant(title, variants) {
  const have = new Set(coreTokens(title));
  return variants.some((v) => {
    const need = coreTokens(v);
    if (!need.length) return false;
    return need.filter((t) => have.has(t)).length / need.length >= 0.75;
  });
}

export const relevantPostings = (postings, variants) => postings.filter((p) => isTitleRelevant(p.title, variants));

export function percentile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
const round = (n) => (n == null ? null : Math.round(n));

const ANNUAL_FLOOR = { INR: 100_000, ZAR: 60_000, PLN: 20_000, BRL: 10_000, MXN: 30_000, default: 8_000 };
const PERIOD_MULT = { hourly: 2080, daily: 260, weekly: 52, monthly: 12, annual: 1 };

export function annualise(value, currency, hint = "unknown") {
  const floor = ANNUAL_FLOOR[currency] ?? ANNUAL_FLOOR.default;
  const plausible = (v) => v >= floor && v <= floor * 100;
  if (!(value > 0)) return null;
  if (plausible(value)) return { value, how: "annual" };
  for (const period of [hint, "hourly", "monthly"]) {
    const m = PERIOD_MULT[period];
    if (m && plausible(value * m)) return { value: value * m, how: period };
  }
  return null;
}

export function computeCompensation(items, currency) {
  const annuals = [];
  const conversions = { annual: 0, converted: 0 };
  let predicted = 0;
  let unusable = 0;
  for (const { posting: p, extraction } of items) {
    if (p.salaryMin == null && p.salaryMax == null) continue;
    if (p.salaryPredicted) { predicted++; continue; }
    const lo = p.salaryMin ?? p.salaryMax;
    const hi = p.salaryMax ?? p.salaryMin;
    const a = annualise((lo + hi) / 2, currency, extraction?.payPeriod);
    if (!a) { unusable++; continue; }
    annuals.push({ id: p.id, value: a.value });
    a.how === "annual" ? conversions.annual++ : conversions.converted++;
  }
  const sorted = annuals.map((a) => a.value).sort((x, y) => x - y);
  return {
    currency,
    period: "annual",
    disclosedCount: sorted.length,
    disclosedShare: items.length ? sorted.length / items.length : 0,
    predictedExcluded: predicted,
    unusableExcluded: unusable,
    convertedToAnnual: conversions.converted,
    median: round(percentile(sorted, 0.5)),
    p25: round(percentile(sorted, 0.25)),
    p75: round(percentile(sorted, 0.75)),
    min: round(sorted[0] ?? null),
    max: round(sorted.at(-1) ?? null),
    evidenceIds: annuals.slice(0, 5).map((a) => a.id),
  };
}

export function computeSkills(items, top = 15) {
  const counts = new Map();
  let withExtraction = 0;
  for (const { posting: p, extraction } of items) {
    if (!extraction) continue;
    withExtraction++;
    const seen = new Set();
    for (const raw of extraction.skills ?? []) {
      const c = canonicalSkill(raw);
      if (!c) continue;
      const key = c.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const e = counts.get(key) ?? { skill: c, count: 0, ids: [] };
      e.count++;
      if (e.ids.length < 3) e.ids.push(p.id);
      counts.set(key, e);
    }
  }
  return {
    postingsWithExtraction: withExtraction,
    top: [...counts.values()]
      .sort((a, b) => b.count - a.count || a.skill.localeCompare(b.skill))
      .slice(0, top)
      .map((e) => ({ skill: e.skill, postings: e.count, share: withExtraction ? e.count / withExtraction : 0, evidenceIds: e.ids })),
  };
}

export function computeDemand(postings, top = 8) {
  const ages = postings.map((p) => p.ageDays).filter((a) => a != null).sort((a, b) => a - b);
  const employers = new Map();
  for (const p of postings) {
    const k = normText(p.company);
    if (!k) continue;
    const e = employers.get(k) ?? { employer: p.company, postings: 0 };
    e.postings++;
    employers.set(k, e);
  }
  const share = (days) => (ages.length ? ages.filter((a) => a <= days).length / ages.length : null);
  return {
    postings: postings.length,
    employersCount: employers.size,
    medianAgeDays: ages.length ? round(percentile(ages, 0.5)) : null,
    shareLast7Days: share(7),
    shareLast30Days: share(30),
    topEmployers: [...employers.values()].sort((a, b) => b.postings - a.postings).slice(0, top),
  };
}

export function computeStats({ postings, batchResults, plan, currency }) {
  const extractions = new Map();
  let failedBatches = 0;
  for (const b of batchResults) {
    if (!b.ok) failedBatches++;
    for (const it of b.items ?? []) extractions.set(String(it.id), it);
  }
  const candidates = relevantPostings(postings, plan.titleVariants);
  const analysed = candidates
    .map((posting) => ({ posting, extraction: extractions.get(String(posting.id)) }))
    .filter((x) => x.extraction?.relevant !== false);
  const aPostings = analysed.map((x) => x.posting);
  return {
    fetchedUnique: postings.length,
    titleRelevant: candidates.length,
    analysed: analysed.length,
    llmRejected: candidates.length - analysed.length,
    failedBatches,
    demand: computeDemand(aPostings),
    compensation: computeCompensation(analysed, currency),
    skills: computeSkills(analysed),
  };
}

export function confidenceCap(n, thresholds) {
  return n >= thresholds.high ? "High" : n >= thresholds.medium ? "Medium" : "Low";
}
const RANK = { Low: 0, Medium: 1, High: 2 };
export const minConfidence = (a, b) => (RANK[a] <= RANK[b] ? a : b);

export function heuristicOutlook(stats) {
  const { analysed, demand } = stats;
  if (analysed === 0) return { rating: "Competitive", reason: "No usable postings were found, so this is a neutral default, not a finding." };
  const perEmployer = demand.employersCount ? analysed / demand.employersCount : 0;
  if (analysed < 15) return { rating: "Hard to fill", reason: `Only ${analysed} open postings: a thin market where qualified candidates are likely scarce.` };
  if (analysed >= 100 && perEmployer < 3) return { rating: "Favourable", reason: `${analysed} postings spread across ${demand.employersCount} employers suggests a deep talent pool.` };
  return { rating: "Competitive", reason: `${analysed} postings from ${demand.employersCount} employers are competing for similar profiles.` };
}

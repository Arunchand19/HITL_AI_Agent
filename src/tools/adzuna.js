import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { ADZUNA_COUNTRIES } from "../schemas.js";

const CURRENCY = {
  us: "USD", gb: "GBP", in: "INR", au: "AUD", ca: "CAD", de: "EUR", fr: "EUR", it: "EUR", nl: "EUR", at: "EUR",
  be: "EUR", es: "EUR", pl: "PLN", nz: "NZD", sg: "SGD", za: "ZAR", br: "BRL", mx: "MXN", ch: "CHF",
};
export const currencyForCountry = (c) => CURRENCY[c] ?? "USD";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createAdzunaClient({ appId, appKey, baseUrl = "https://api.adzuna.com", fetchImpl = fetch, maxAttempts = 3, baseDelayMs = 800 }) {
  return {
    async search({ country, what, where, maxDaysOld, distanceKm, page = 1, resultsPerPage = 50 }) {
      if (!appId || !appKey) throw new Error("ADZUNA_APP_ID / ADZUNA_APP_KEY are not set");
      const params = new URLSearchParams({
        app_id: appId,
        app_key: appKey,
        results_per_page: String(Math.min(resultsPerPage, 50)),
        what,
        sort_by: "date",
        "content-type": "application/json",
      });
      if (where) params.set("where", where);
      if (maxDaysOld) params.set("max_days_old", String(maxDaysOld));
      if (distanceKm) params.set("distance", String(distanceKm));
      const url = `${baseUrl}/v1/api/jobs/${country}/search/${page}?${params}`;

      let lastErr;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
          if (res.ok) return await res.json();
          const retryable = res.status === 429 || res.status >= 500;
          lastErr = new Error(`Adzuna HTTP ${res.status}`);
          if (!retryable) throw Object.assign(lastErr, { fatal: true });
          const retryAfter = Number(res.headers?.get?.("retry-after"));
          await sleep(retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : baseDelayMs * 2 ** (attempt - 1));
        } catch (e) {
          if (e.fatal) throw e;
          lastErr = e;
          if (attempt < maxAttempts) await sleep(baseDelayMs * 2 ** (attempt - 1));
        }
      }
      throw new Error(`Adzuna request failed after ${maxAttempts} attempts: ${lastErr?.message}`);
    },
  };
}

export function normalisePosting(r) {
  const created = r.created ? new Date(r.created) : null;
  const ageDays = created && !isNaN(created) ? Math.max(0, Math.floor((Date.now() - created.getTime()) / 864e5)) : null;
  return {
    id: String(r.id),
    title: (r.title ?? "").replace(/<[^>]+>/g, "").trim(),
    company: r.company?.display_name ?? "",
    location: r.location?.display_name ?? "",
    created: r.created ?? null,
    ageDays,
    salaryMin: Number.isFinite(+r.salary_min) && r.salary_min != null ? +r.salary_min : null,
    salaryMax: Number.isFinite(+r.salary_max) && r.salary_max != null ? +r.salary_max : null,
    salaryPredicted: String(r.salary_is_predicted) === "1",
    contractTime: r.contract_time ?? null,
    url: r.redirect_url ?? null,
    description: (r.description ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 500),
  };
}

export function createSearchJobsTool(client) {
  return tool(
    async (args) => {
      try {
        const data = await client.search(args);
        const postings = (data.results ?? []).map(normalisePosting);
        const meta = { query: args, returned: postings.length, totalAvailable: data.count ?? null, error: null };
        const summary =
          `Returned ${postings.length} postings (about ${data.count ?? "?"} match in total) for "${args.what}" in "${args.where ?? args.country}", page ${args.page ?? 1}. ` +
          (postings.length ? `Sample titles: ${postings.slice(0, 5).map((p) => p.title).join("; ")}` : "No results; try broader or alternative titles.");
        return [summary, { postings, meta }];
      } catch (e) {
        const meta = { query: args, returned: 0, totalAvailable: null, error: e.message };
        return [`ERROR: ${e.message}. Do not retry the identical call; adjust the query or stop.`, { postings: [], meta }];
      }
    },
    {
      name: "search_jobs",
      description:
        "Search real, current job postings on Adzuna. Returns up to 50 postings per page. Call it once per title variant, and request page 2+ of a query when you need more volume.",
      schema: z.object({
        country: z.enum(ADZUNA_COUNTRIES).describe("Adzuna country code"),
        what: z.string().describe("Job title keywords, e.g. 'data analyst'"),
        where: z.string().optional().describe("City / region text, e.g. 'Bangalore'"),
        maxDaysOld: z.number().int().min(1).max(365).optional(),
        distanceKm: z.number().int().min(1).max(200).optional(),
        page: z.number().int().min(1).max(10).optional(),
        resultsPerPage: z.number().int().min(1).max(50).optional(),
      }),
      responseFormat: "content_and_artifact",
    },
  );
}

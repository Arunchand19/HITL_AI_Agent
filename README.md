# Talent Market Scout Agent (JavaScript / LangGraph.js)

A human-in-the-loop agent that turns a hiring request ("Data Analyst, Bangalore") into an evidence-backed
**talent market brief**: how many jobs are open, what they pay, which skills employers ask for, and how hard
the role will be to hire. It pauses to ask the user when the request is ambiguous, gathers real postings from
the Adzuna API through LangChain tool calling, analyses them in parallel batches, and writes a structured brief
(JSON + Markdown) in which every number is computed in code from the postings.

> Language choice: the assessment prefers Python but allows any language "if clearly justified". I used
> JavaScript (LangGraph.js) at the requester's request; it implements the same primitives
> (`StateGraph`, `interrupt`, `Command({resume})`, `MemorySaver`, `Send`, `Store`).

## The graph

```
START → intake → assess ─ ambiguous ─→ clarify ⏸ interrupt() ─┐
                   │  ▲__________________________________________│  (re-assess with answers; max 2 rounds)
                 clear
                   ▼
              planSearch ─ approvePlan? ─→ reviewPlan ⏸ interrupt()
                   │                            │
                   └────────→ fetchJobs ←───────┘      (LLM decides the search_jobs tool calls)
                                 │
          too few postings ─→ broaden ─→ fetchJobs      (max 2 retries)
          enough / retries used up
                                 ▼
              Send × N ─→ analyseBatch (parallel LLM extraction) ─→ merge (pure code stats)
                                                                     ▼
                                                         writeBrief (Pydantic-style Zod schema) → finalize → END
```

Files: `src/graph.js` (wiring + the two conditional edges), `src/nodes.js` (all nodes), `src/state.js` (typed state),
`src/schemas.js` (Zod schemas for every LLM output), `src/analysis/stats.js` (all numbers), `src/tools/adzuna.js`
(the `@tool`), `src/llm.js` (retries + fallback model), `src/runner.js` (start/resume helper), `src/cli.js`, `src/server.js` + `public/index.html`.

### Requirements checklist
| Requirement | Where |
|---|---|
| `StateGraph` with typed state | `src/state.js` (`Annotation.Root`, each field commented) |
| `interrupt()` + `Command({resume})` | `clarify` and `reviewPlan` nodes; `step()` in `src/runner.js` |
| Checkpointer | `MemorySaver`, resumed on the same `thread_id` |
| Conditional edges | `assess → clarify/planSearch`; `fetchJobs → broaden/analyseBatch/merge` |
| Jobs API as `@tool` bound to the model | `createSearchJobsTool` (`tool()`), bound with `bindTools`; the model picks titles/pages |
| Structured output | Zod schemas + `withStructuredOutput` (`src/schemas.js`) |
| Parallel batches (`Send`) | `routeAfterFetch` fans out one `analyseBatch` per `BATCH_SIZE` postings |
| Retries / fallback model | `structured()` in `src/llm.js`; template brief if the LLM still fails |
| Web UI handling the pause | `npm run web` |
| Second pause (approve/edit plan) | `--approve-plan` / checkbox in the UI |
| Long-term memory (Store) | `InMemoryStore` remembers an explicitly requested currency per user |

## Setup

Requires **Node 20+** (`nvm use`).

```bash
npm install
Copy-Item .env.example .env   # PowerShell; then set GROQ_API_KEY and Adzuna credentials in .env
```

The default provider is Groq (`LLM_PROVIDER=groq`), using the OpenAI-compatible endpoint. Set your own `GROQ_API_KEY` in the ignored local `.env`; do not commit credentials. For real job data, also add `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` (free keys: https://developer.adzuna.com/). To use another provider, set `LLM_PROVIDER=openai` with `OPENAI_API_KEY`, or `LLM_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`.

## Run

```bash
npm start                                   # interactive CLI
npm start -- --role "Data Analyst" --location Bangalore --approve-plan
npm run web                                 # UI at http://localhost:3000
npm run samples                             # regenerates two offline, synthetic sample runs
npm test                                    # offline tests: unit + fakes + real LangChain/HTTP stack against local mock servers
```
Output (`outputs/<run>/brief.json`, `brief.md`, `questions.json`) is also printed.

`samples/` includes two sample runs: a clear request with no questions and an ambiguous request that pauses and records its clarifying questions and answers. Each includes JSON and Markdown briefs. Samples use synthetic demo data and are explicitly labeled; they are not live market findings.

## How the brief stays honest

* **LLM never does arithmetic.** It only extracts per-posting facts (relevant?, skills, stated pay period) and writes prose.
  Counts, medians, quartiles, shares, top employers and skill counts are computed in `stats.js`.
* **Dedupe:** by normalised `title|company|location`, which also catches the same ad re-posted under a new id.
* **Skills:** counted once per posting; variants merged via an alias table (`Postgres`/`PostgreSQL` → `PostgreSQL`).
* **Pay:** only employer-disclosed pay (Adzuna's *predicted* salaries are excluded). Hourly/monthly figures are
  annualised using the posting-stated period, otherwise by magnitude per currency (`annualise()`). One currency,
  annual; optional conversion with the free Frankfurter FX API. Implausible values are excluded and counted.
* **Confidence thresholds** (set in `config.js`, enforced in code by `writeBrief`): number of postings behind the
  insight **≥ 30 → High, ≥ 10 → Medium, else Low**; compensation insights are additionally capped at Medium when
  fewer than 20% of postings disclose pay. The model's own tag can only be *lowered* by these rules, and its
  `postingCount` is clamped to the real count for that basis.
* **Outlook:** the LLM picks Favourable / Competitive / Hard to fill from the computed facts with the spec's definitions;
  a deterministic fallback exists. Posting counts are a *demand proxy only*; there is no candidate-supply data.
* **Edge cases:** large result sets → batches of `BATCH_SIZE` (default 100, i.e. splitting starts earlier than the spec's 200 so one extraction call never has to emit hundreds of items), analysed in parallel and merged; few postings → broaden twice (window, radius, seniority, region)
  then continue and say so; vague answers → re-ask at most twice then proceed with recorded assumptions; API 429/5xx/timeouts →
  exponential backoff, then recorded as a warning (the run still completes); no pay data → no salary band.
  Posting text is treated as untrusted data in all prompts.

## What has and hasn't been verified without live keys
Verified by `npm test`: the full graph with fakes, and (`test/integration.test.js`) the **real** `createAgent` stack (LangChain
Anthropic client, tool binding, structured-output parsing, the Adzuna HTTP client with retry/backoff) pointed at local mock
servers via `LLM_BASE_URL` / `ADZUNA_BASE_URL`. Not verifiable offline: real model answer quality, and Adzuna's exact live responses.

## Known limitations
* Needs live keys; the offline tests use fakes, so prompt quality has to be judged with real runs (`npm run samples`).
* Adzuna descriptions are truncated snippets (~500 chars) so skills are under-counted; Adzuna coverage varies by country.
* Title relevance is a token-overlap heuristic + LLM check; unusual titles can be missed or let through.
* Pay-period detection is heuristic; `MemorySaver` and `InMemoryStore` are in-process (a restart loses paused runs and memory).
* Outlook is based on posting volume and concentration only.

## Deploy on Render

1. Push the repo to GitHub (`.env` is git-ignored).
2. Render dashboard → **New → Blueprint** → select the repo; `render.yaml` configures the service (Node 20, `npm ci`, `npm run web`, health check `/healthz`).
3. When prompted, enter `GROQ_API_KEY`, `ADZUNA_APP_ID`, and `ADZUNA_APP_KEY` (stored as secrets, not in the repo).
4. Open the generated `https://<name>.onrender.com` URL.

Notes: the free plan sleeps when idle (first request is slow) and runs a single instance, which matters because paused runs live in
`MemorySaver` in that process; a restart/redeploy loses in-flight pauses. Each visitor is limited to `RUNS_PER_HOUR_PER_IP` runs/hour
to protect your API credits.

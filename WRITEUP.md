# Talent Market Scout: write-up

## Architecture
An explicit LangGraph `StateGraph`; routing decisions live in conditional edges, not inside prompts.
**State** (`src/state.js`): `request` (normalised role/location/country/seniority/currency), `clarifications` (Q/A pairs, append-reducer),
`pendingQuestions`, `clarifyRounds`, `plan` (title variants, where, window, radius, target), `retries`, `postings`
(reducer = union deduped on title|company|location, so parallel/ repeated fetches merge safely), `searchLog`,
`batchResults` (append-reducer written by parallel branches), `stats`, `brief`, `markdown`, and `assumptions`/`warnings`
(append-reducers that become the brief's run notes).
**Nodes:** intake → assess → [clarify] → planSearch → [reviewPlan] → fetchJobs → [broaden] → analyseBatch×N (Send) → merge → writeBrief → finalize.
I split *what the LLM is good at* (understanding ambiguity, extracting skills from messy text, writing prose, judging
the outlook) from *what code is good at* (dedupe, counting, medians, currency/period normalisation, confidence caps), so each
number in the brief is reproducible from the postings. The model decides *how* to call the jobs tool (variants, paging), but the
plan fixes country, window and radius, because otherwise "broaden" could silently do nothing.

## Human-in-the-loop
`assess` returns 1-3 questions when a wrong guess would materially change results ("Engineer", unmappable place). The conditional edge routes to
`clarify`, which calls `interrupt({questions})`. State is checkpointed (`MemorySaver`, keyed by `thread_id`); the CLI/UI shows the questions, then
calls `graph.stream(new Command({resume: answers}), {thread_id})`. The node re-executes from its top and `interrupt()` now returns the answers; they are
appended to state and the graph loops back to `assess`, which can re-ask if answers were vague (bounded at 2 rounds, then it proceeds with recorded
assumptions). A clear request never touches the pause. An optional second pause (`reviewPlan`) lets the user approve or edit the search titles.

## Failure modes (honest)
* I could only unit-test the graph against fakes; prompt quality and the thresholds are untuned against real data until `npm run samples` is run with keys.
* Adzuna returns short truncated descriptions, so skill shares are underestimates, and pay is disclosed in a minority of postings (often 10-30%), which makes salary bands rest on a biased sample.
* Posting volume ≠ talent scarcity. The outlook has no supply-side data, so it is a judgement from demand volume/concentration and can be wrong for roles with huge applicant pools.
* Title relevance is heuristic (token overlap + LLM check). "Data Analyst" may miss "Insights Specialist" and may admit near-misses.
* Pay-period detection by magnitude can misclassify (e.g. a low monthly INR figure); such postings are excluded when implausible, not guessed.
* Broadening trades precision for volume (wider radius/older ads); it is recorded in the notes but can overstate current demand.
* Same ad cross-posted with different titles/companies (agencies) won't be deduped. State is in memory: a server restart loses paused runs.

## What's next
Persistent checkpointer/store (SQLite/Postgres); fetch full descriptions for better skill coverage; salary-period extraction as a first-class
LLM field with evidence quotes; evaluation set of hand-labelled postings to tune relevance and confidence thresholds; skills taxonomy (ESCO/O*NET) instead of an
alias table; time-series (posting velocity) for outlook; streaming progress to the UI; deploy the web app.

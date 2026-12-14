# Talent Market Scout — Project Write-up

## Architecture
The agent is a LangGraph `StateGraph`: **intake → assess → clarify (if needed) → plan search → optional plan review → fetch → optional broaden → parallel analysis → merge → write brief**. Conditional edges make routing explicit, while `Send` fans relevant postings into parallel batches. Typed state (`src/state.js`) carries the normalized request, user answers, search plan, postings, batch results, computed statistics, assumptions, warnings, and final brief. Reducers append run notes and batch results, and deduplicate merged postings.

This separation keeps model judgment (interpreting requests, extracting skills, writing narrative) apart from deterministic code (deduplication, counts, pay statistics, and confidence limits). As a result, reported metrics are reproducible from the collected postings rather than model-generated arithmetic.

## Human-in-the-loop
When a role or location is materially ambiguous, `assess` routes to `clarify`, which pauses with `interrupt()` and presents up to three questions. The graph checkpoints state under a `thread_id`; the CLI or web UI submits answers using `Command({ resume })` on that same thread. The clarification node resumes, records answers, and assessment runs again. It can ask again, but only for a bounded number of rounds; unresolved ambiguity is recorded as an assumption. If enabled, a second interrupt lets the user approve or edit the search plan before fetching.

## Failure modes
Search coverage depends on Adzuna availability and its often-truncated descriptions, so relevant jobs or skills may be missed. Title matching can exclude unusual synonyms or include near-matches. Salary is disclosed selectively, and heuristic pay-period handling can misclassify values; salary results can therefore be biased or thin. Posting volume is only a demand proxy—not candidate supply—so the hiring outlook can be wrong. Broadening increases coverage but includes older or more distant ads, potentially overstating current demand. Model extraction and prose can also be incomplete or inaccurate; offline tests use fakes and mocks, so live answer quality is not established. Finally, the in-memory checkpointer loses paused runs after a process restart.

## What’s next
Persist checkpoints in SQLite or Postgres so runs survive restarts. Add an evaluation set of labelled postings to measure and tune relevance, skill extraction, and confidence. Retrieve fuller job descriptions and require evidence for pay-period extraction. Improve skill normalization with a maintained taxonomy, and incorporate candidate-supply or time-series data before making stronger hiring-outlook claims.

# Sample runs

Generate the two required runs with real keys configured in `.env`:

```bash
npm run samples
```

This writes (each with `brief.json`, `brief.md`, `questions.json`):

* `01_clear_data_analyst_bangalore/` - "Data Analyst, Bangalore": goes straight through, no questions.
* `02_ambiguous_engineer_texas/` - "Engineer, Texas": triggers the clarifying pause; scripted answers are in `scripts/run-samples.js`.

Commit the generated files. They are intentionally not pre-filled: sample output must come from real postings, not fixtures.

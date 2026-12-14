import "dotenv/config";

const int = (v, d) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d);

export const config = {
  provider: process.env.LLM_PROVIDER ?? "anthropic",
  model: process.env.LLM_MODEL ?? "claude-sonnet-5-5",
  fallbackModel: process.env.FALLBACK_MODEL || null,
  llmBaseUrl: process.env.LLM_BASE_URL || undefined,
  adzunaBaseUrl: process.env.ADZUNA_BASE_URL || "https://api.adzuna.com",
  adzunaAppId: process.env.ADZUNA_APP_ID,
  adzunaAppKey: process.env.ADZUNA_APP_KEY,

  minRelevantPostings: int(process.env.MIN_RELEVANT_POSTINGS, 20),
  maxBroadenRetries: 2,
  maxClarifyRounds: 2,
  batchSize: int(process.env.BATCH_SIZE, 100),
  maxToolCallsPerFetch: 8,
  maxToolTurns: 6,
  defaultCountry: process.env.DEFAULT_COUNTRY ?? "us",

  confidence: { high: 30, medium: 10 },
  minSalarySample: 5,
};

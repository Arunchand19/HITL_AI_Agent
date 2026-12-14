import { config } from "./config.js";

const originalWarn = console.warn;
console.warn = (...a) => (String(a[0]).startsWith("Anthropic structured output relies on forced tool calling") ? undefined : originalWarn(...a));

async function makeChatModel(model, cfg) {
  if (cfg.provider === "openai" || cfg.provider === "groq") {
    const { ChatOpenAI } = await import("@langchain/openai");
    return new ChatOpenAI({
      model,
      apiKey: cfg.llmApiKey,
      configuration: cfg.llmBaseUrl ? { baseURL: cfg.llmBaseUrl } : undefined,
    });
  }
  if (cfg.provider === "anthropic") {
    const { ChatAnthropic } = await import("@langchain/anthropic");
    return new ChatAnthropic({ model, apiKey: cfg.llmApiKey, maxTokens: 16000, ...(cfg.llmBaseUrl ? { anthropicApiUrl: cfg.llmBaseUrl } : {}) });
  }
  throw new Error(`Unsupported LLM_PROVIDER "${cfg.provider}". Use "groq", "openai", or "anthropic".`);
}

export async function createLLM(cfg = config) {
  const primary = await makeChatModel(cfg.model, cfg);
  const fallback = cfg.fallbackModel && cfg.fallbackModel !== cfg.model ? await makeChatModel(cfg.fallbackModel, cfg) : null;

  async function attempt(model, name, schema, messages) {
    const nudged = [...messages, ["human", `Return your answer by calling the "${name}" tool exactly once.`]];
    const options = cfg.provider === "groq" ? { name, method: "functionCalling" } : { name };
    return model.withStructuredOutput(schema, options).invoke(nudged);
  }

  return {
    async structured(name, schema, messages) {
      let lastErr;
      let msgs = messages;
      for (let i = 0; i < 2; i++) {
        try {
          return schema.parse(await attempt(primary, name, schema, msgs));
        } catch (e) {
          lastErr = e;
          msgs = [...messages, ["human", `Your previous answer failed validation: ${String(e.message).slice(0, 400)}. Return a corrected, schema-valid answer.`]];
        }
      }
      if (fallback) {
        try {
          return schema.parse(await attempt(fallback, name, schema, msgs));
        } catch (e) {
          lastErr = e;
        }
      }
      throw new Error(`Structured output "${name}" failed: ${lastErr?.message}`);
    },
    toolModel: (tools) => primary.bindTools(tools),
  };
}

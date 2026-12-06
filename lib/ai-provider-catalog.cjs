// Single source of truth for the canonical AI provider ORDER.
// Owner-authorized priority, 2026-12-06 (GitHub #1156).
// Gemini → Groq → Z.ai → DeepSeek → Cerebras → Mistral → OpenRouter → OpenAI → Together → Anthropic
// Anthropic is emergency-only. Deterministic fallback is non-AI and never
// final-export eligible. All ten AI providers remain automatic.

const CANONICAL_AI_PROVIDER_ORDER = [
  "gemini",
  "groq",
  "zai",
  "deepseek",
  "cerebras",
  "mistral",
  "openrouter",
  "openai",
  "together",
  "anthropic",
];

const ALL_CONFIGURED_PROVIDERS = CANONICAL_AI_PROVIDER_ORDER;

// Anthropic is the only emergency-only provider.
const EMERGENCY_ONLY_PROVIDERS = ["anthropic"];

// No providers are manual-only — all 10 AI providers are automatic.
const NON_AUTOMATIC_PROVIDERS = [];

const PROVIDER_API_KEY_ENV = {
  zai: "ZAI_API_KEY",
  cerebras: "CEREBRAS_API_KEY",
  mistral: "MISTRAL_API_KEY",
  groq: "GROQ_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  together: "TOGETHER_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

const AI_PROVIDER_API_KEY_ENVS = CANONICAL_AI_PROVIDER_ORDER.map((p) => PROVIDER_API_KEY_ENV[p]);
const ALL_PROVIDER_API_KEY_ENVS = AI_PROVIDER_API_KEY_ENVS;

module.exports = {
  CANONICAL_AI_PROVIDER_ORDER,
  ALL_CONFIGURED_PROVIDERS,
  EMERGENCY_ONLY_PROVIDERS,
  NON_AUTOMATIC_PROVIDERS,
  PROVIDER_API_KEY_ENV,
  AI_PROVIDER_API_KEY_ENVS,
  ALL_PROVIDER_API_KEY_ENVS,
};

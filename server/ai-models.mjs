/* The AI providers the ID reader can use, and the models recommended for reading ID cards and passports.
 * Model names change often, so a recommendation is a pattern: the newest model in the provider's own list that matches
 * it is shown (the provider's list is read when Admin opens the AI tab). `fallback` is used only when that list can't be
 * read. Admin can still pick any other model, or type a name. */

export const PROVIDERS = ["openrouter", "openai", "gemini", "anthropic"];

/** tag: "best" — the recommended choice; "cheap" — fastest and cheapest; "accurate" — most accurate (slower, dearer). */
export const RECOMMENDED = {
  openrouter: [
    { match: /^google\/gemini-[\d.]+-flash$/, fallback: "google/gemini-flash-latest", tag: "best" },
    { match: /^anthropic\/claude-haiku-[\d.]+$/, fallback: "anthropic/claude-haiku-5.5", tag: "cheap" },
    { match: /^anthropic\/claude-sonnet-[\d.]+$/, fallback: "anthropic/claude-sonnet-5.5", tag: "accurate" },
  ],
  openai: [
    { match: /^gpt-[\d.]+-mini$/, fallback: "gpt-5-mini", tag: "best" },
    { match: /^gpt-[\d.]+-nano$/, fallback: "gpt-5-nano", tag: "cheap" },
    { match: /^gpt-[\d.]+$/, fallback: "gpt-5", tag: "accurate" },
  ],
  gemini: [
    { match: /^gemini-[\d.]+-flash$/, fallback: "gemini-flash-latest", tag: "best" },
    { match: /^gemini-[\d.]+-flash-lite$/, fallback: "gemini-flash-lite-latest", tag: "cheap" },
    { match: /^gemini-[\d.]+-pro$/, fallback: "gemini-pro-latest", tag: "accurate" },
  ],
  anthropic: [
    { match: /^claude-sonnet-\d+(-\d+)?$/, fallback: "claude-sonnet-5-5", tag: "best" },
    { match: /^claude-haiku-\d+(-\d+)?$/, fallback: "claude-haiku-5-5", tag: "cheap" },
    { match: /^claude-opus-\d+(-\d+)?$/, fallback: "claude-opus-5-5", tag: "accurate" },
  ],
};

/** "gemini-3.8-flash" → [3, 8]; "claude-sonnet-5-5" → [5, 5]: for picking the newest. */
const versionOf = (id) => (String(id).match(/\d+/g) || []).map(Number);
const newer = (a, b) => { const x = versionOf(a), y = versionOf(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

/** The recommended models for a provider, resolved against its live list of model ids (or the fallbacks without one). */
export function recommendedFor(provider, liveIds = null) {
  return (RECOMMENDED[provider] || []).map((r) => {
    let id = r.fallback;
    if (liveIds && liveIds.length) {
      const hits = liveIds.filter((x) => r.match.test(x));
      if (hits.length) id = hits.reduce((a, b) => (newer(b, a) ? b : a));
    }
    return { id, tag: r.tag };
  });
}

/** The model a provider starts with (its "best" recommendation). */
export const defaultModel = (provider, liveIds = null) => (recommendedFor(provider, liveIds)[0] || {}).id || "";

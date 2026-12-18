import type { Definition } from "./tools";
import type { Hit } from "./types";
import { clip, formatHits } from "./format";
import { ProviderError } from "./http";

export const extra: Definition = {
  name: "web_research",
  tags: ["research", "deep", "synthesis", "citations"],
  description:
    "Use Exa Deep to investigate a question and synthesize an answer with sources. Costs more than ordinary search.",
  required: ["query"],
  properties: { query: { type: "string", pattern: "\\S", maxLength: 8192 } },
  async execute({ query, maxCharacters }, config, http, signal) {
    const res = (await http.post(
      "/search",
      {
        query,
        type: "deep",
        outputSchema: { type: "text" },
        numResults: config.numResults,
      },
      signal,
    )) as { output?: { content?: string }; results?: Hit[] };
    if (!res.output?.content) throw new ProviderError("Exa returned no research answer.");
    const text = clip(res.output.content, maxCharacters ?? Math.min(50000, config.maxCharacters * 4));
    const sources = res.results?.slice(0, config.numResults).map(({ title, url }) => ({ title, url }));
    return sources?.length ? text + "\n\n" + formatHits(sources, config.maxCharacters) : text;
  },
};

export const kernel = {
  searchPath: "/search",
  fetchPath: "/contents",
  /** Header the API key travels in, and its expected value for the key "kernel-key". */
  authHeader: "x-api-key",
  authValue: "kernel-key",
  reply: { results: [{ title: "Hit", url: "https://example.test/a", highlights: ["found it"] }] },
  output: "[1] Hit\nhttps://example.test/a\nfound it",
};

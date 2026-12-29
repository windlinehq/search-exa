export const kernel = {
  searchPath: "/search",
  fetchPath: "/contents",
  /** Header the API key travels in. */
  authHeader: "x-api-key",
  reply: { results: [{ title: "Hit", url: "https://example.test/a", highlights: ["found it"] }] },
  output: "[1] Hit\nhttps://example.test/a\nfound it",
};

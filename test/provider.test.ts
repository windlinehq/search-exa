import { expect, test } from "bun:test";
import { fetchTool, searchTool, fakeApi, textOf } from "./helpers";

const hit = {
  title: "Bun 1.4",
  url: "https://bun.sh/blog",
  publishedDate: "2026-10-01T00:00:00Z",
  highlights: ["fast", "runtime"],
};

test("web_search sends the key, maps options to Exa's body and formats results", async () => {
  const { client, seen } = fakeApi(() => ({ results: [hit] }));
  const tool = searchTool(client);
  const r = await tool.invoke({
    query: "bun release",
    numResults: 3,
    includeDomains: ["bun.sh"],
    recency: "week",
    category: "news",
  });
  expect(r.isError).toBeUndefined();
  expect(textOf(r)).toBe("[1] Bun 1.4\nhttps://bun.sh/blog\n2026-10-01\nfast\n...\nruntime");
  const [s] = seen;
  expect(s?.path).toBe("/search");
  expect(s?.headers.get("x-api-key")).toBe("k-123");
  expect(s?.body).toMatchObject({
    query: "bun release",
    type: "auto",
    numResults: 3,
    includeDomains: ["bun.sh"],
    category: "news",
    contents: { highlights: { maxCharacters: 2000 } },
  });
  const since = Date.parse(String(s?.body.startPublishedDate));
  expect(Date.now() - since).toBeGreaterThan(6.9 * 86_400_000);
  expect(Date.now() - since).toBeLessThan(7.1 * 86_400_000);
});

test("web_search accepts the maximum numResults, honours contents modes and omits unspecified categories", async () => {
  const { client, seen } = fakeApi(() => ({ results: [] }));
  const tool = searchTool(client);
  expect(textOf(await tool.invoke({ query: "x", numResults: 25, contents: "text" }))).toBe("No results.");
  await tool.invoke({ query: "x", contents: "none" });
  expect(seen[0]?.body).toMatchObject({ numResults: 25, contents: { text: { maxCharacters: 2000 } } });
  expect(seen[0]?.body.category).toBeUndefined();
  expect(seen[1]?.body.contents).toBeUndefined();
});

test("web_search truncates long excerpts", async () => {
  const { client } = fakeApi(() => ({ results: [{ url: "https://a.b", text: "x".repeat(5000) }] }));
  const out = textOf(await searchTool(client).invoke({ query: "q", maxCharacters: 300 }));
  expect(out.endsWith("...")).toBe(true);
  expect(out.length).toBeLessThan(400);
});

test("web_fetch posts urls to /contents and reports URLs Exa could not fetch", async () => {
  const { client, seen } = fakeApi(() => ({
    results: [{ url: "https://a.test", title: "A", text: "hello" }],
    statuses: [
      { id: "https://a.test", status: "success" },
      { id: "https://b.test", status: "error", error: { tag: "CRAWL_NOT_FOUND", httpStatusCode: 404 } },
    ],
  }));
  const r = await fetchTool(client).invoke({ urls: ["https://a.test", "https://b.test"] });
  expect(r.isError).toBeUndefined();
  expect(textOf(r)).toBe(
    "[1] A\nhttps://a.test\nhello\n\nCould not fetch:\nhttps://b.test: CRAWL_NOT_FOUND (404)",
  );
  expect(seen[0]?.path).toBe("/contents");
  expect(seen[0]?.body).toEqual({
    urls: ["https://a.test", "https://b.test"],
    text: { maxCharacters: 8000 },
  });
});

test("web_fetch is an error when nothing comes back", async () => {
  const { client } = fakeApi(() => ({
    results: [],
    statuses: [{ id: "https://b.test", status: "error", error: { tag: "SOURCE_NOT_AVAILABLE" } }],
  }));
  const r = await fetchTool(client).invoke({ urls: ["https://b.test"] });
  expect(r.isError).toBe(true);
  expect(textOf(r)).toContain("https://b.test: SOURCE_NOT_AVAILABLE");
  expect((await fetchTool(client).invoke({ urls: [] })).isError).toBe(true);
});

test("web_search uses domain defaults unless the caller supplies filters", async () => {
  const { client, seen } = fakeApi(() => ({ results: [hit] }));
  const tool = searchTool(client, { includeDomains: ["example.org"] });
  await tool.invoke({ query: "topic" });
  expect(seen[0]?.body).toHaveProperty("includeDomains", ["example.org"]);
  await tool.invoke({ query: "topic", excludeDomains: ["skip.test"] });
  expect(seen[1]?.body).toHaveProperty("excludeDomains", ["skip.test"]);
  expect(seen[1]?.body).not.toHaveProperty("includeDomains");
});

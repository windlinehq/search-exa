import { expect, test } from "bun:test";
import { extra } from "../src/extra";
import { defaults } from "../src/settings";
import { fakeApi } from "./helpers";

test("deep research requests text synthesis and retains sources", async () => {
  const { seen, client } = fakeApi(() => ({
    output: { content: "Answer" },
    results: [{ title: "Source", url: "https://a.test" }],
  }));
  const result = await extra.execute({ query: "topic" }, defaults, client, AbortSignal.timeout(500));
  expect(seen[0]).toMatchObject({
    path: "/search",
    body: { query: "topic", type: "deep", outputSchema: { type: "text" } },
  });
  expect(result).toBe("Answer\n\n[1] Source\nhttps://a.test");
});

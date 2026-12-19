import { expect, test } from "bun:test";
import type { ConfigRecord } from "@windline/sdk";
import { defaults, resolveConfig, validateConfig } from "../src/config";
import { provider } from "../src/provider";

test("applies local fallbacks when the core snapshot contains no explicit config", () => {
  const current = resolveConfig({} as ConfigRecord);
  expect(current).toEqual(defaults);
  expect(current).not.toHaveProperty("apiKeySecret");
});

test("validates file-only endpoint and credential selectors safely", () => {
  validateConfig({
    baseUrl: "https://exa.example/api",
    apiKeyEnv: "EXA_API_KEY",
    apiKeySecret: "secret:exa-key:vault",
    mode: provider.defaultMode,
    includeDomains: ["docs.example.org"],
    excludeDomains: ["archive.example.org"],
    researchEnabled: true,
    numResults: 8,
    maxCharacters: 2000,
    timeoutMs: 30000,
    extendedTimeoutMs: 120000,
  });
  expect(() => validateConfig({ baseUrl: "https://user:pass@exa.example" })).toThrow(
    "Expected an HTTP(S) API base URL without credentials, query, or fragment.",
  );
  expect(() => validateConfig({ baseUrl: "https://exa.example/?key=secret" })).toThrow(
    "Expected an HTTP(S) API base URL without credentials, query, or fragment.",
  );
  expect(() => validateConfig({ apiKeySecret: "secret:raw key:vault" })).toThrow(
    "Expected a secret@1 reference in secret:ID[:PROVIDER] form.",
  );
  expect(() => validateConfig({ includeDomains: ["https://example.org"] })).toThrow(
    "Use up to 100 unique hostnames without URLs or paths.",
  );
  expect(() => validateConfig({ includeDomains: ["example.org", "EXAMPLE.ORG"] })).toThrow(
    "Use up to 100 unique hostnames without URLs or paths.",
  );
});

test("manifest exposes only public search controls to the client config API", async () => {
  const manifest = await Bun.file(new URL("../windline.json", import.meta.url)).json();
  const config = manifest.config as {
    $schema: string;
    properties: Record<string, { "x-windline"?: { editable?: boolean } }>;
  };
  const editable = Object.entries(config.properties)
    .filter(([, property]) => property["x-windline"]?.editable === true)
    .map(([key]) => key)
    .sort();

  expect(manifest.provides).toEqual(["tools@1"]);
  expect(manifest.permissions).toEqual([
    "secret.plugin.windline-search-exa.read",
    "config.plugins.windline-search-exa.read",
    "config.plugins.windline-search-exa.write",
  ]);
  expect(config.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
  expect(editable).toEqual([
    "excludeDomains",
    "extendedTimeoutMs",
    "includeDomains",
    "maxCharacters",
    "mode",
    "numResults",
    "researchEnabled",
    "timeoutMs",
  ]);
  expect(["apiKeyEnv", "apiKeySecret", "baseUrl"].some((key) => config.properties[key]?.["x-windline"]?.editable)).toBe(
    false,
  );
});

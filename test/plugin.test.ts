import { expect, test } from "bun:test";
import type { ConfigHandle, ConfigRecord, PluginContext } from "@windline/sdk";
import { tools } from "../src/runs";
import { extra } from "../src/extra";
import { resolveApiKey, resolveConfig } from "../src/config";
import { provider } from "../src/provider";
import searchPlugin from "../src/index";
import { kernel } from "./fixture";

const caller = { caller: "plugin:agent" };
const stranger = { caller: "plugin:other" };
const name = "windline-search-" + provider.id;
const proof = { delegation: "test" };

function context(initial: Record<string, unknown> = {}) {
  let current: ConfigRecord = Object.freeze({ ...initial }) as ConfigRecord;
  const listeners: Array<(next: ConfigRecord, previous: ConfigRecord) => void | Promise<void>> = [];
  const providers: string[] = [];
  const secrets = new Map<string, string>();
  let secretRead: ((id: string) => Promise<unknown>) | undefined;
  const events: unknown[] = [];
  const config: Partial<ConfigHandle> = {
    get: () => current,
    onChange(listener) {
      listeners.push(listener);
      return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
    onInvalidate: () => () => {},
    invalidate() {},
    list: async () => [],
    describe: async () => { throw new Error("Not used in this fixture."); },
    patch: async () => { throw new Error("Not used in this fixture."); },
    action: async () => { throw new Error("Not used in this fixture."); },
  };
  const ctx = {
    name,
    dataDir: "/tmp/search-exa-test",
    missingWantedScopes: [],
    config,
    permissions: {
      check: ({ principal }: { principal?: string }) => ({
        allowed: principal !== stranger.caller,
        userId: "owner",
      }),
    },
    tokens: {
      verifyDelegation(value: string) {
        if (value !== proof.delegation) throw new Error("Invalid delegation");
        return { userId: "owner", plugin: name };
      },
    },
    scopes: {
      providers: (scope: string) => scope === "secret@1" ? [...providers] : [],
      async call(scope: string, secretProvider: string, method: string, input: { id: string }) {
        if (scope !== "secret@1" || !providers.includes(secretProvider) || method !== "get")
          throw new Error("Wrong secret provider call.");
        if (secretRead) return secretRead(input.id);
        const value = secrets.get(input.id);
        if (value === undefined) throw new Error("Missing fixture secret.");
        return { value };
      },
    },
    async emit(_scope: string, _event: string, data: unknown) {
      events.push(data);
      return { cancelled: false, errors: [], cancels: [] };
    },
  } as unknown as PluginContext;

  return {
    ctx,
    events,
    providers,
    secrets,
    setSecretRead(handler: (id: string) => Promise<unknown>) { secretRead = handler; },
    async update(next: Record<string, unknown>) {
      const previous = current;
      current = Object.freeze({ ...next }) as ConfigRecord;
      await Promise.all(listeners.map((listener) => listener(current, previous)));
    },
  };
}

test("tool calls use each committed config snapshot and keep run records private", async () => {
  const headers: (string | null)[] = [];
  const requestBodies: Record<string, unknown>[] = [];
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      headers.push(req.headers.get(kernel.authHeader));
      requestBodies.push(await req.json() as Record<string, unknown>);
      return Response.json(kernel.reply);
    },
  });
  const envA = "WINLINE_EXA_TEST_KEY_A";
  const envB = "WINLINE_EXA_TEST_KEY_B";
  const previousA = process.env[envA];
  const previousB = process.env[envB];
  process.env[envA] = "kernel-key";
  process.env[envB] = "rotated-key";
  const fixture = context({
    baseUrl: server.url.href,
    apiKeyEnv: envA,
    includeDomains: ["docs.example.org"],
  });
  const runs = tools(fixture.ctx);
  try {
    const req = { name: "web_search", input: { query: "test" }, sessionId: "a" };
    const first = await runs.scope.invokeTool(caller, { ...req, callId: "first" });
    expect(first.content).toEqual([{ type: "text", text: kernel.output }]);
    expect(requestBodies[0]).toMatchObject({ includeDomains: ["docs.example.org"] });
    expect(await runs.scope.getToolRun(stranger, "first")).toBeNull();
    expect(await runs.scope.listToolRuns(stranger)).toEqual([]);
    expect(await runs.scope.getToolRun(caller, "first")).toMatchObject({ status: "completed", result: first });

    await fixture.update({
      baseUrl: server.url.href,
      apiKeyEnv: envB,
      includeDomains: ["news.example.org"],
    });
    const second = await runs.scope.invokeTool(caller, { ...req, callId: "second" });
    expect(second.isError).toBeUndefined();
    expect(headers).toEqual(["kernel-key", "rotated-key"]);
    expect(requestBodies[1]).toMatchObject({ includeDomains: ["news.example.org"] });
    expect(JSON.stringify(await runs.scope.listToolRuns(caller))).not.toContain("kernel-key");
    expect(JSON.stringify(await runs.scope.listToolRuns(caller))).not.toContain("rotated-key");
  } finally {
    await runs.close();
    if (previousA === undefined) delete process.env[envA];
    else process.env[envA] = previousA;
    if (previousB === undefined) delete process.env[envB];
    else process.env[envB] = previousB;
  }
});

test("validates arguments, delegation and tool identity before dispatch", async () => {
  const fixture = context({ baseUrl: "http://127.0.0.1:1" });
  const runs = tools(fixture.ctx);
  try {
    const req = { name: "web_search", callId: "check", input: { query: "test" } };
    expect((await runs.scope.invokeTool(caller, { ...req, name: "other" })).errorCode).toBe("TOOL_NOT_FOUND");
    expect((await runs.scope.invokeTool(caller, { ...req, delegation: "bad" })).errorCode).toBe(
      "TOOL_PERMISSION_DENIED",
    );
    expect((await runs.scope.invokeTool(caller, { ...req, ...proof, ownerUserId: "someone" })).errorCode).toBe(
      "TOOL_PERMISSION_DENIED",
    );
    for (const input of [{ query: " " }, { query: "q", numResults: 99 }, { query: "q", apiKey: "key" }])
      expect((await runs.scope.invokeTool(caller, { ...req, input })).errorCode).toBe("TOOL_INVALID_INPUT");
    for (const urls of [[], ["file:///tmp/a"], ["https://user:pass@example.org"], Array(11).fill("https://example.org")])
      expect((await runs.scope.invokeTool(caller, { ...req, name: "web_fetch", input: { urls } })).errorCode).toBe(
        "TOOL_INVALID_INPUT",
      );
    expect(await runs.scope.listToolRuns(caller)).toEqual([]);
  } finally {
    await runs.close();
  }
});

test("cancellation, timeout, caller abort and unload interrupt pending secret reads", async () => {
  const fixture = context({ baseUrl: "http://127.0.0.1:1", apiKeySecret: "secret:pending:vault" });
  fixture.providers.push("vault");
  fixture.setSecretRead(() => new Promise(() => {}));
  const runs = tools(fixture.ctx);
  try {
    const req = { name: "web_search", input: { query: "test" } };
    const first = runs.scope.invokeTool(caller, { ...req, callId: "cancel" });
    expect(await runs.scope.cancelToolRun(stranger, "cancel")).toBe(false);
    expect(await runs.scope.cancelToolRun(caller, "cancel")).toBe(true);
    expect((await first).errorCode).toBe("TOOL_ABORTED");

    const timeout = await runs.scope.invokeTool(caller, { ...req, callId: "timeout", timeoutMs: 15 });
    expect(timeout.errorCode).toBe("TOOL_TIMEOUT");
    const abort = await runs.scope.invokeTool(caller, { ...req, callId: "signal", signal: AbortSignal.abort() });
    expect(abort.errorCode).toBe("TOOL_ABORTED");
    const last = runs.scope.invokeTool(caller, { ...req, callId: "unload" });
    await runs.close();
    expect((await last).errorCode).toBe("TOOL_PROVIDER_UNLOADED");
  } finally {
    await runs.close();
  }
});

test("secret references resolve on demand without exposing API key values", async () => {
  const fixture = context({ apiKeySecret: "secret:search-key:vault", apiKeyEnv: "UNUSED_SEARCH_KEY" });
  fixture.providers.push("other", "vault");
  fixture.secrets.set("search-key", "secret-value");
  expect(await resolveApiKey(fixture.ctx, resolveConfig(fixture.ctx.config.get()))).toBe("secret-value");
  expect(JSON.stringify(fixture.ctx.config.get())).not.toContain("secret-value");

  fixture.providers.splice(1, 1);
  await expect(resolveApiKey(fixture.ctx, resolveConfig(fixture.ctx.config.get()))).rejects.toThrow(
    "Could not read the configured API key.",
  );
});

test("API errors and redirects never echo keys or forward credentials", async () => {
  const requests: string[] = [];
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      requests.push(new URL(req.url).pathname);
      if (requests.length === 1) return new Response("secret-api-key", { status: 401 });
      return Response.redirect(new URL("/elsewhere", req.url), 307);
    },
  });
  const env = "WINLINE_EXA_TEST_ERROR_KEY";
  const previous = process.env[env];
  process.env[env] = "secret-api-key";
  const fixture = context({ baseUrl: server.url.href, apiKeyEnv: env });
  const runs = tools(fixture.ctx);
  try {
    for (const callId of ["auth", "redirect"]) {
      const result = await runs.scope.invokeTool(caller, { callId, name: "web_search", input: { query: "test" } });
      expect(result.errorCode).toBe("TOOL_EXECUTION_ERROR");
      expect(JSON.stringify(result)).not.toContain("secret-api-key");
    }
    expect(requests).toEqual([kernel.searchPath, kernel.searchPath]);
  } finally {
    await runs.close();
    if (previous === undefined) delete process.env[env];
    else process.env[env] = previous;
  }
});

test("disabling research hides its tool and blocks direct calls immediately", async () => {
  const fixture = context({
    baseUrl: "http://127.0.0.1:1",
    apiKeySecret: "secret:unused:vault",
    researchEnabled: true,
  });
  const runs = tools(fixture.ctx);
  let lookups = 0;
  fixture.providers.push("vault");
  fixture.setSecretRead(async () => {
    lookups++;
    return { value: "test" };
  });
  try {
    expect((await runs.scope.listTools(caller)).map((tool) => tool.name)).toContain(extra.name);
    await fixture.update({
      baseUrl: "http://127.0.0.1:1",
      apiKeySecret: "secret:unused:vault",
      researchEnabled: false,
    });
    expect((await runs.scope.listTools(caller)).map((tool) => tool.name)).toEqual(["web_search", "web_fetch"]);
    expect(await runs.scope.getTool(caller, extra.name)).toBeNull();
    const result = await runs.scope.invokeTool(caller, { name: extra.name, callId: "disabled", input: { query: "topic" } });
    expect(result.errorCode).toBe("TOOL_NOT_FOUND");
    expect(lookups).toBe(0);
  } finally {
    await runs.close();
  }
});

test("committed research changes announce the tool catalog update", async () => {
  const fixture = context({ researchEnabled: true });
  await searchPlugin.init(fixture.ctx);
  const scope = searchPlugin.scopes?.["tools@1"] as unknown as Record<string, Function>;
  const call = (method: string, ...args: unknown[]) => Reflect.apply(scope[method]!, undefined, args);
  try {
    expect((await call("listTools", caller) as Array<{ name: string }>).map((tool) => tool.name)).toContain(extra.name);
    await fixture.update({ researchEnabled: false });
    expect((await call("listTools", caller) as Array<{ name: string }>).map((tool) => tool.name)).toEqual([
      "web_search",
      "web_fetch",
    ]);
    expect(fixture.events).toEqual([{
      provider: name,
      reason: "removed",
      added: [],
      removed: [extra.name],
    }]);
    await fixture.update({ researchEnabled: true });
    expect(fixture.events).toEqual([
      { provider: name, reason: "removed", added: [], removed: [extra.name] },
      { provider: name, reason: "added", added: [extra.name], removed: [] },
    ]);
  } finally {
    await searchPlugin.unload?.();
  }
});

import { run } from "./cli";
import { TOOLS_EDITABLE_FIELDS } from "@windline/sdk";
import type { ConfigRecord, PluginDefinition, ToolsScopeProvider } from "@windline/sdk";
import { tools } from "./runs";
import { resolveConfig, config } from "./config";

let state: { tools: ReturnType<typeof tools>; stopConfigListener: () => void } | undefined;

// Core binds method descriptors before init, so resolve the live provider on each call.
function bind<T extends object>(
  keys: readonly (keyof T & string)[],
  select: (ready: NonNullable<typeof state>) => T,
) {
  return Object.fromEntries(
    keys.map((key) => [
      key,
      (...args: unknown[]) => {
        if (!state) throw new Error("Search is unavailable.");
        const provider = select(state);
        return Reflect.apply(provider[key] as Function, provider, args);
      },
    ]),
  );
}

export default {
  run,
  scopes: {
    "tools@1": bind<ToolsScopeProvider>(
      ["listTools", "getTool", "invokeTool", "cancelToolRun", "getToolRun", "listToolRuns"],
      (s) => s.tools.scope,
    ),
  },
  config,
  editableFields: TOOLS_EDITABLE_FIELDS,
  async init(context) {
    const runtime = tools(context);
    const stopConfigListener = context.config.onChange(async (next: ConfigRecord, previous: ConfigRecord) => {
      const wasEnabled = resolveConfig(previous).researchEnabled;
      const enabled = resolveConfig(next).researchEnabled;
      if (enabled === wasEnabled) return;
      await context.emit("tools@1", "ToolsChanged", {
        provider: context.name,
        reason: enabled ? "added" : "removed",
        added: enabled ? ["web_research"] : [],
        removed: !enabled ? ["web_research"] : [],
      }, undefined, { editableFields: [] }).catch(() => {});
    });
    state = { tools: runtime, stopConfigListener };
  },
  async unload() {
    const ready = state;
    state = undefined;
    ready?.stopConfigListener();
    await ready?.tools.close();
  },
} satisfies PluginDefinition;

import type { ConfigExtension, ConfigRecord, PluginContext } from "@windline/sdk";
import { provider } from "./provider";

export interface SearchConfig {
  baseUrl: string;
  apiKeyEnv: string;
  apiKeySecret?: string;
  mode: string;
  numResults: number;
  maxCharacters: number;
  timeoutMs: number;
  extendedTimeoutMs: number;
  includeDomains: string[];
  excludeDomains: string[];
  researchEnabled: boolean;
}

export const defaults: Readonly<SearchConfig> = Object.freeze({
  baseUrl: provider.baseUrl,
  apiKeyEnv: provider.keyEnv,
  mode: provider.defaultMode,
  numResults: 8,
  maxCharacters: 2000,
  timeoutMs: 30000,
  extendedTimeoutMs: 120000,
  includeDomains: [],
  excludeDomains: [],
  researchEnabled: true,
});

const integerBounds = {
  numResults: [1, provider.maxResults],
  maxCharacters: [100, 50000],
  timeoutMs: [1000, 300000],
  extendedTimeoutMs: [1000, 300000],
} as const;

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const SECRET_REF = /^secret:([^:\s]+)(?::([^:\s]+))?$/;
const ENV_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const TRAILING_SLASH = /\/+$/;

type ParsedSecretRef = { id: string; provider?: string };
const configCache = new WeakMap<ConfigRecord, SearchConfig>();
const secretRefCache = new WeakMap<SearchConfig, ParsedSecretRef | null>();

const record = (values: ConfigRecord) => values as Record<string, unknown>;

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function integerValue(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : fallback;
}

function domainList(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : [];
}

/** Core deliberately does not inject schema defaults; apply the plugin's fallbacks here. */
export function resolveConfig(values: ConfigRecord): SearchConfig {
  const cached = configCache.get(values);
  if (cached) return cached;
  const current = record(values);
  const apiKeySecret = typeof current.apiKeySecret === "string" ? current.apiKeySecret : undefined;
  const resolved: SearchConfig = {
    baseUrl: stringValue(current.baseUrl, defaults.baseUrl).replace(TRAILING_SLASH, ""),
    apiKeyEnv: stringValue(current.apiKeyEnv, defaults.apiKeyEnv),
    ...(apiKeySecret ? { apiKeySecret } : {}),
    mode: stringValue(current.mode, defaults.mode),
    numResults: integerValue(current.numResults, defaults.numResults),
    maxCharacters: integerValue(current.maxCharacters, defaults.maxCharacters),
    timeoutMs: integerValue(current.timeoutMs, defaults.timeoutMs),
    extendedTimeoutMs: integerValue(current.extendedTimeoutMs, defaults.extendedTimeoutMs),
    includeDomains: domainList(current.includeDomains),
    excludeDomains: domainList(current.excludeDomains),
    researchEnabled: typeof current.researchEnabled === "boolean" ? current.researchEnabled : defaults.researchEnabled,
  };
  configCache.set(values, resolved);
  secretRefCache.set(resolved, apiKeySecret ? (secretReference(apiKeySecret) ?? null) : null);
  return resolved;
}

function validDomains(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > 100) return false;
  return value.every(
    (host) =>
      typeof host === "string" &&
      host.length <= 255 &&
      host.split(".").every((part) => DOMAIN_LABEL.test(part)),
  ) && new Set(value.map((host) => host.toLowerCase())).size === value.length;
}

function secretReference(value: unknown): ParsedSecretRef | undefined {
  if (typeof value !== "string") return undefined;
  const match = SECRET_REF.exec(value);
  if (!match) return undefined;
  return { id: match[1]!, ...(match[2] ? { provider: match[2] } : {}) };
}

function validateBaseUrl(value: unknown): void {
  if (typeof value !== "string") throw new Error("Expected an HTTP(S) API base URL without credentials, query, or fragment.");
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.search || url.hash)
      throw new Error();
  } catch {
    throw new Error("Expected an HTTP(S) API base URL without credentials, query, or fragment.");
  }
}

export function validateConfig(values: ConfigRecord): void {
  const candidate = record(values);
  if (candidate.baseUrl !== undefined) validateBaseUrl(candidate.baseUrl);
  if (candidate.apiKeyEnv !== undefined &&
      (typeof candidate.apiKeyEnv !== "string" || !ENV_NAME.test(candidate.apiKeyEnv)))
    throw new Error("Expected an environment variable name for the API key.");
  if (candidate.apiKeySecret !== undefined && !secretReference(candidate.apiKeySecret))
    throw new Error("Expected a secret@1 reference in secret:ID[:PROVIDER] form.");
  if (candidate.mode !== undefined &&
      (typeof candidate.mode !== "string" || !provider.modes.includes(candidate.mode)))
    throw new Error("Choose a supported search mode.");
  if (candidate.includeDomains !== undefined && !validDomains(candidate.includeDomains))
    throw new Error("Use up to 100 unique hostnames without URLs or paths.");
  if (candidate.excludeDomains !== undefined && !validDomains(candidate.excludeDomains))
    throw new Error("Use up to 100 unique hostnames without URLs or paths.");
  if (candidate.researchEnabled !== undefined && typeof candidate.researchEnabled !== "boolean")
    throw new Error("Choose on or off for web research.");
  for (const [key, [min, max]] of Object.entries(integerBounds)) {
    const value = candidate[key];
    if (value !== undefined && (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max))
      throw new Error(`Expected ${key} to be an integer from ${min} to ${max}.`);
  }
}

export const config: ConfigExtension = { validate: validateConfig };

/** Resolve credentials only inside the plugin process; secrets never enter config values or descriptions. */
export async function resolveApiKey(context: PluginContext, config: SearchConfig): Promise<string | undefined> {
  if (!config.apiKeySecret) return process.env[config.apiKeyEnv]?.trim() || undefined;

  try {
    const cachedRef = secretRefCache.get(config);
    const ref = cachedRef !== undefined ? cachedRef : (secretReference(config.apiKeySecret) ?? null);
    if (!ref) throw new Error();
    const providers = context.scopes.providers("secret@1");
    const name = ref.provider ?? (providers.length === 1 ? providers[0] : undefined);
    if (!name || !providers.includes(name)) throw new Error();
    const result = (await context.scopes.call("secret@1", name, "get", { id: ref.id })) as { value?: unknown };
    if (typeof result?.value !== "string" || !result.value.trim()) throw new Error();
    return result.value.trim();
  } catch {
    throw new Error("Could not read the configured API key.");
  }
}

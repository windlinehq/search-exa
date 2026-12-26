# windline-search-exa

An Exa plugin that provides deferred `tools@1` calls and public search configuration through the Windline config API. Windline Agent can discover the tools with `tool_search` and call them by provider and tool name.

## Install

Run from this checkout with Windline Core in the adjacent `core` directory.

```sh
bun ../core/bin/windline.ts plugin install --local "$PWD" --copy
bun ../core/bin/windline.ts config validate
```

## Interactive setup

Run `windline plugin search-exa setup` in a terminal. Choose a credential source, set the default search mode and result count, then review and confirm the changes. Use `windline plugin search-exa setup --help` for help.

Set `EXA_API_KEY` in the Windline service environment and restart the service, or choose an existing `secret@1` reference. Only the variable name or the reference is stored in `config.toml`. Updating file-only settings from setup requires a Core version with CLI setup support. On older Core, use the operator settings below.

## API key and operator configuration

Configuration is stored in Windline's `config.toml`. Set `EXA_API_KEY` in the Windline service environment, or point `apiKeySecret` at an existing `secret@1` value. A configured secret reference takes priority over the environment variable. The plugin reads credentials inside its process and never includes key values in config API responses, tool descriptions, or run records.

```toml
[windline-search-exa]
apiKeyEnv = "EXA_API_KEY"
# apiKeySecret = "secret:ID:PROVIDER"
baseUrl = "https://api.exa.ai"
mode = "auto"
numResults = 8
maxCharacters = 2000
timeoutMs = 30000
extendedTimeoutMs = 120000
includeDomains = []
excludeDomains = []
researchEnabled = true
```

`apiKeyEnv`, `apiKeySecret`, and `baseUrl` are operator-managed file settings. They are not exposed for client editing. The API base URL receives the API key, so set it only to a trusted endpoint. `apiKeySecret` must be a `secret:ID` or `secret:ID:PROVIDER` reference, and the plugin needs read permission for that `secret@1` provider.

The public search settings are editable through the config API. Their values are committed to `config.toml` when saved and take effect immediately after commit. They are defaults for tool calls, not site access restrictions. If either domain filter is included in a `web_search` call, that call's filters replace both defaults.

The plugin no longer reads or writes its pre-release `settings.json`. If an API key was stored there, configure an environment variable or `apiKeySecret` before using the migrated plugin.

To grant a user access to read and edit plugin configuration, grant `config.plugins.windline-search-exa.read` and `config.plugins.windline-search-exa.write`. The plugin itself needs only `secret.plugin.windline-search-exa.read` to resolve configured secret references.

## Tools

Use this input to call a specific provider through Agent's `tool_call`.

```json
{"name":"windline-search-exa/web_search","arguments":{"query":"Bun release notes","numResults":3,"includeDomains":["bun.sh"]}}
```

- `web_search` requires `query`. Optional fields include `numResults` (1 to 25), `includeDomains`, `excludeDomains`, `recency` (`day`, `week`, `month`, `year`) and `maxCharacters` per result. Use `category` to narrow results, for example to `news`, `research paper` or `github`. Set `contents` to `highlights` (default), `text` or `none`.
- `web_fetch` accepts `urls`, an array of 1 to 10 HTTP(S) URLs, plus optional `maxCharacters` per page. Results are numbered with their source URLs. Failed pages are listed separately.
- `web_research` takes a `query` and optional `maxCharacters`. It requests a synthesized answer from [Exa Deep](https://exa.ai/docs/reference/search) and lists the returned sources.

Tool arguments go to Exa. Calls may consume credits, including calls interrupted after dispatch. Agent's usual approvals apply. The plugin keeps active calls and the 64 most recent finished calls in memory. Only the calling plugin or a principal with the corresponding `tools.runs.read` or `tools.runs.manage` permission can inspect or cancel them.

## Defaults

Supported search modes are `auto`, `fast`, and `deep`. Defaults are 8 results, 2,000 characters per excerpt, a 30 second search and fetch timeout, and a 120 second research timeout. Character limits range from 100 to 50,000. Page text and synthesized answers default to four times the excerpt size, capped at 50,000.

Turn off **Enable web research** to hide `web_research` and reject new calls immediately. Calls already running continue. This switch only controls `web_research`; the `deep` search mode remains available to `web_search`.

## Development

Run `bun install --frozen-lockfile`, `bun run typecheck` and `bun test`. Tests use local responses and temporary data. The provider adapter and mapping tests were adapted from `valet-search-exa` under AGPL-3.0.

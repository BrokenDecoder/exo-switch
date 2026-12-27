# Local plugins

Exo Switch plugins are local, opt-in extension folders. They can route
inference deterministically, record provider telemetry, and expose explicit
actions for harness or app integrations. The plugin layer is loaded from
`~/ExoProxy/plugins/` and is **disabled by default**.

## Folder layout

```text
~/ExoProxy/plugins/
  demo-router-telemetry/
    exo-plugin.json
    plugin.ps1       # Windows action command
    plugin.sh        # Linux/macOS action command
    README.md
```

Copy the checked-in [`plugins/demo-router-telemetry`](../plugins/demo-router-telemetry)
folder into `~/ExoProxy/plugins/`, open **Wiring & Engine → Plugins**, enable
the master switch, and click **Reload catalog**. A malformed manifest is shown
as a catalog error and is not loaded.

## Manifest

`exo-plugin.json` is strict JSON. Unknown fields are ignored so the format can
grow, but the fields below are validated:

| Field | Meaning |
| --- | --- |
| `slug` | Stable identifier, 1–64 characters: letters, digits, `-`, `_`. Must start with a letter or digit. |
| `name` | Display name, required, at most 120 bytes. |
| `version`, `author`, `description` | Optional metadata (bounded lengths). |
| `capabilities` | Subset of `provider.route`, `provider.observe`, `actions`. Capabilities are advisory: the host only invokes declared hooks. |
| `routes` | Ordered deterministic route rules for `provider.route`. |
| `actions` | Explicit user-triggered commands for `actions`. |
| `commands` | Platform command arrays: `windows`, `linux`, `macos`. Each is an argv array, not a shell string. Commands run with the plugin folder as cwd. |
| `timeout_ms` | Action/command timeout, clamped to 100–15000 ms (default 1500). |

### Deterministic routes

```json
{
  "capabilities": ["provider.route"],
  "routes": [
    {
      "model_regex": "^demo-route/([a-z0-9_-]+)/(.+)$",
      "provider_capture": 1,
      "model_capture": 2,
      "path_prefix": "responses"
    }
  ]
}
```

The first matching enabled plugin and rule wins. `provider` can be a fixed
provider ID, or `provider_capture` can select capture group `N` from
`model_regex`. `model_capture` optionally rewrites the model to that capture.
The selected provider must already exist in Exo Switch; an unknown provider is
skipped and written to the trace log. `exo/<provider>/<model>` aggregation
routes are pinned before plugin routing and are never overridden.

With the sample rule, a client request whose model is
`demo-route/relay/gpt-5` routes to provider `relay` with model `gpt-5`.
Routes are evaluated before failover selection and work for native and bridged
protocols. A route with `path_prefix` only matches paths beginning with that
string (`responses`, `messages`, and so on).

### Telemetry

Declaring `provider.observe` makes the host append one JSON object per request
to `events.jsonl` beside the manifest. Records include:

```json
{"event":"request","provider":"relay","model":"gpt-5","path":"responses","status":200,"stream":true,"cache_hit":false,"duration_ms":412,"observed_at":"...","plugin":"demo-router-telemetry"}
```

The host owns this file. It caps it at 5 MiB and rotates the previous file to
`events.prev.jsonl`. Telemetry does not include prompts, response bodies, API
keys or authorization headers.

### Actions (harness and app integrations)

`actions` are never run automatically. When the plugin is enabled, the user
clicks an action in the Plugins dialog (or calls the local editor API). The
host sends one JSON object on stdin:

```json
{
  "hook": "action",
  "slug": "demo-router-telemetry",
  "action": "report",
  "input": {},
  "context": {
    "app_version": "2.0.4",
    "platform": "windows",
    "provider_ids": ["relay", "local"]
  }
}
```

The command must write one JSON value to stdout. Plain text is wrapped as
`{"ok":true,"output":"..."}`. A non-zero exit, timeout, invalid UTF-8 or output
over 1 MiB fails the action. The process receives a minimal environment
(`PATH`, platform shell variables and `EXO_PLUGIN_*`), not inherited provider
API keys. It still runs with the user's filesystem permissions and can read
files; only install plugins you trust.

Actions are the extension point for harness work such as Claude Desktop
theming or redirecting Claude Desktop to standalone Claude Code, and for app
work such as additional model-test checks. Keep destructive harness changes
explicit, backed up by the action, and gated by a preview in the plugin UI.

## Local API

`GET /_api/plugins` is a local read-only discovery route. Mutating routes
require the same `X-Exo-Editor: 1` local-editor guard as the dashboard's other
tools:

| Route | Purpose |
| --- | --- |
| `GET /_api/plugins` | Reload/scan the catalog and return manifests, errors, capability/action metadata and the plugin directory (local read-only). |
| `POST /_api/plugins/toggle` | `{ "slug": "...", "enabled": true|false }`; persists the per-plugin disabled list. |
| `POST /_api/plugins/action` | `{ "slug": "...", "action": "...", "input": {...} }`; invokes a declared action. |

The master switch is stored as `settings.plugins_enabled` (the normal
`/_api/settings` endpoint). A plugin is runnable only when the master switch
is on, the plugin is not in `plugins_disabled`, and it declares the relevant
capability.

## Safety and limits

- There is no remote installation or marketplace execution in this version;
  copy a reviewed folder into the plugin directory and reload.
- Commands are direct argv execution (no shell interpolation), have a timeout,
  run with a minimal environment and are not started for route lookups or
  telemetry.
- Capability manifests are not a sandbox. A local command can access files as
  the current user; review source before enabling it.
- Route rules are intentionally small and deterministic. They do not evaluate
  arbitrary code or inspect prompt contents.
- Plugin changes take effect after **Reload catalog** or an app restart.

## Reference sample

[`plugins/demo-router-telemetry`](../plugins/demo-router-telemetry) provides a
working route rule, host-written telemetry, two explicit actions and Windows/
Unix command examples. Its README includes a three-step installation guide.

# Demo Router + Telemetry plugin

This is the reference sample for Exo Switch's local plugin format. Copy this
folder to `~/ExoProxy/plugins/demo-router-telemetry/`, enable **Plugins** in the
dashboard, and reload the catalog.

- `provider.route` matches `demo-route/<provider-id>/<model-id>` and routes to
  that provider after validating it exists.
- `provider.observe` makes the host append request telemetry to `events.jsonl`
  in this folder (including provider, model, status, duration and cache flag).
- The `report` and `claude-plan` actions demonstrate explicit harness/app
  actions. The sample never modifies a harness configuration.
- Windows runs `plugin.cmd` through `cmd.exe` (fast startup, no PowerShell
  requirement). `plugin.ps1` is an equivalent PowerShell alternative; point
  the manifest's `commands.windows` at it if you prefer PowerShell.

See [docs/PLUGINS.md](../../docs/PLUGINS.md) for the manifest and hook reference.

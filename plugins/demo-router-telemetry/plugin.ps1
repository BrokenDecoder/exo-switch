$ErrorActionPreference = 'Stop'
$raw = [Console]::In.ReadToEnd()
try { $req = $raw | ConvertFrom-Json } catch {
  @{ ok = $false; message = 'Invalid JSON input.' } | ConvertTo-Json -Compress -Depth 5
  exit 0
}
if ($req.hook -eq 'action' -and $req.action -eq 'report') {
  $providers = @($req.context.provider_ids)
  @{ ok = $true; message = 'Demo plugin is active.'; platform = $req.context.platform; providers = $providers } |
    ConvertTo-Json -Compress -Depth 5
  exit 0
}
if ($req.hook -eq 'action' -and $req.action -eq 'claude-plan') {
  @{ ok = $true; message = 'Harness actions can inspect or update a harness configuration. This sample intentionally returns a plan without writing files.'; plan = 'Point Claude Desktop at the standalone Claude Code engine only after reviewing its version and config paths.' } |
    ConvertTo-Json -Compress -Depth 5
  exit 0
}
@{ ok = $true } | ConvertTo-Json -Compress -Depth 5

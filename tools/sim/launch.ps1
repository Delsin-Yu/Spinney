<#
.SYNOPSIS
  Start the mock provider, and by default a throwaway VS Code window that talks to it.

.DESCRIPTION
  Dev-only: `tools/**` is excluded from the .vsix, so none of this ships. Nothing leaves this
  machine and nothing is billed - every answer comes from `tools/sim/mock-provider.mjs`, a
  DeepSeek-shaped endpoint on 127.0.0.1.

  Two modes.

  Window mode (the default) launches the harness's own throwaway window: a private
  `--user-data-dir` and `--extensions-dir`, the installed `de-yu.spinney-*` build linked in, and
  two model cards pointed at the mock (`Sim A` = 262144 tokens, `Sim B` = 1048576, so the ctx
  readout moves when you switch). Your settings, your `spinney.model` and your real sessions are
  not touched: the workspace lock lives under the profile's own storage root.

  Mock-only mode (`-MockOnly`) starts just the endpoint and prints the provider / two-card JSON
  to paste into a window you already have. That window then needs any API key for the `Mock`
  provider (`Spinney: Set API Key`) - the value is never checked.

  Every reply from the `steps` script is a real turn shape: a fake thinking block, one read-only
  tool call per round (`list_dir`, then `read_file`, filtered against the tools the request
  actually advertises), a step line in the answer, and a closing Summary whose `agreement` line
  compares the card named by the frozen prompt with the model the request was sent as. A
  dropdown that disagrees with the envelope shows up as `agreement: MISMATCH` in the transcript.

.EXAMPLE
  powershell -File tools/sim/launch.ps1
  The throwaway window. Send three short messages, switch Sim A to Sim B, click
  "Continue with new context", and read the new tree's Summary block. Ctrl+C kills the window.

.EXAMPLE
  powershell -File tools/sim/launch.ps1 -MockOnly -Port 8791
  Just the endpoint, plus the settings JSON to paste. Ctrl+C stops it.

.EXAMPLE
  powershell -File tools/sim/launch.ps1 -Script plain -Delay 0
  A window whose answers are one line each, with no tool calls at all.

.NOTES
  Preconditions: `node` on PATH, and the extension installed once
  (`powershell -File build-deploy.ps1`) so window mode has a build to link.
#>
[CmdletBinding()]
param(
  # Port the mock endpoint listens on (mock-only mode).
  [int]$Port = 8791,
  # Control-plane port of the throwaway window (window mode). Must be free.
  [int]$ControlPort = 8731,
  # Which script answers a chat request: `steps` (thinking + tool steps + summary),
  # `plain` (one text line, no tools), `storm` (the customer's 15-way fan-out).
  [ValidateSet('steps', 'plain', 'storm')][string]$Script = 'steps',
  # Per-answer latency, so streaming is visible instead of instant.
  [int]$Delay = 40,
  # Start only the endpoint and print the settings to paste. No window is launched.
  [switch]$MockOnly,
  # Run `npm run compile` first. Window mode links the *installed* build, so a fresh
  # `build-deploy.ps1` is what actually matters there; this is for a mock-only run.
  [switch]$Compile,
  # Workspace root the `steps` script names its tool arguments from. Defaults to this repo,
  # and must match the folder the window has open or the tool arguments will not resolve.
  [string]$Workspace = ''
)

$ErrorActionPreference = 'Stop'

# `tools/sim/launch.ps1` -> the repository root.
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not $Workspace) { $Workspace = $repo }
Set-Location $repo

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'node is not on PATH; the mock provider is a node script.'
}

Write-Host "launch: repo      $repo"
Write-Host "launch: node      $(node --version)"

if ($Compile) {
  Write-Host 'launch: npm run compile'
  npm run compile
  if ($LASTEXITCODE -ne 0) { throw "npm run compile failed ($LASTEXITCODE)" }
}

if ($MockOnly) {
  Write-Host "launch: mock only  script=$Script port=$Port workspace=$Workspace"
  Write-Host 'launch: Ctrl+C stops it. Paste the JSON below into your settings.json.'
  Write-Host ''
  & node tools/sim/mock-provider.mjs --script $Script --port $Port --workspace $Workspace --delay $Delay --print-settings
  exit $LASTEXITCODE
}

Write-Host "launch: window     script=$Script control port=$ControlPort"
Write-Host 'launch: a throwaway profile, its own extensions dir, the installed build linked in.'
Write-Host 'launch: Ctrl+C kills the window and the mock.'
Write-Host ''
$fixture = Join-Path $repo '.spinney\sim\workspace'
& node tools/sim/run.mjs --gui --script $Script --port $ControlPort --delay $Delay --fixture $fixture
exit $LASTEXITCODE

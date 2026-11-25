param(
  [string]$Edge = "${env:ProgramFiles(x86)}/Microsoft/Edge/Application/msedge.exe"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $root 'studio/engine.js'))) {
  throw 'Build the Studio with node scripts/build-studio.mjs first.'
}
Push-Location -LiteralPath $root
try {
  $originalEdge = $env:MOONPICROSS_EDGE
  $env:MOONPICROSS_EDGE = $Edge
  node scripts/test-studio-files.mjs
  if ($LASTEXITCODE -ne 0) { throw 'The Studio browser acceptance test failed.' }
} finally {
  $env:MOONPICROSS_EDGE = $originalEdge
  Pop-Location
}

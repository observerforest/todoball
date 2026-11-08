# Inspect actual shipped native binaries; do not rely on the runner's installed runtimes.
param([Parameter(Mandatory = $true)][string]$Resources)
$ErrorActionPreference = 'Stop'
$manifest = Get-Content (Join-Path $Resources 'manifest.json') -Raw | ConvertFrom-Json
if ($manifest.implementation -ne 'native') { throw 'Expected native MCP resources' }
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
if (!(Test-Path $vswhere)) { throw 'Visual Studio locator is unavailable' }
$dumpbin = & $vswhere -latest -products '*' -find 'VC\Tools\MSVC\**\bin\Hostx64\x64\dumpbin.exe' | Select-Object -First 1
if ($LASTEXITCODE -ne 0 -or !$dumpbin) { throw 'DLL inspection tool is unavailable' }
$binaries = @($manifest.binaries.psobject.Properties | Where-Object { $_.Name -like 'win-*' })
if (!$binaries.Count) { throw 'No Windows MCP executable in manifest' }
foreach ($binary in $binaries) {
  $executable = Join-Path $Resources $binary.Value.path
  $imports = & $dumpbin /DEPENDENTS $executable
  if ($LASTEXITCODE -ne 0) { throw 'Failed to inspect MCP DLL dependencies' }
  $imports | Write-Output
  $text = $imports -join "`n"
  if ($text -match '(?im)^\s*(?:vcruntime|msvcp|msvcr|concrt|ucrtbase)[\w.-]*\.dll\s*$' -or
      $text -match '(?im)^\s*api-ms-win-crt-[\w.-]+\.dll\s*$') {
    throw 'Native MCP must statically link its C runtime; unexpected runtime DLL dependency'
  }
  Write-Output "Native MCP DLL inspection passed: $($binary.Name), no separate C runtime required."
}

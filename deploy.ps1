# Copy only the site files (index.html, css, js, web.config) to a target folder.
# Never copies zip/xml health data, tests or tools.
# Usage: powershell -ExecutionPolicy Bypass -File deploy.ps1 -Target C:\inetpub\apple-health
param([Parameter(Mandatory = $true)][string]$Target)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
New-Item -ItemType Directory -Force -Path $Target | Out-Null
foreach ($d in @('css', 'js')) {
    $dst = Join-Path $Target $d
    if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }
    Copy-Item -LiteralPath (Join-Path $src $d) -Destination $dst -Recurse
}
foreach ($f in @('index.html', 'web.config')) {
    Copy-Item -LiteralPath (Join-Path $src $f) -Destination (Join-Path $Target $f) -Force
}
Get-ChildItem -LiteralPath $Target -Recurse -File | ForEach-Object { $_.FullName.Substring($Target.Length) }

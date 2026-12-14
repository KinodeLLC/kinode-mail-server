$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'check-kinode-mail-imports.ps1')
. (Join-Path $PSScriptRoot 'kinode-mail-source-fingerprint.ps1')
$temporary = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$root = [IO.Path]::GetFullPath((Join-Path $temporary ('kinode-import-test-' + [guid]::NewGuid().ToString('N'))))
if (-not $root.StartsWith($temporary, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe test directory.' }
try {
    $app = Join-Path $root 'app'
    New-Item -ItemType Directory -Path $app | Out-Null
    Set-Content -LiteralPath (Join-Path $app 'server.js') -Value "import './missing.mjs';"
    try { Assert-KinodeMailLocalImports $app; throw 'A missing runtime import passed validation.' }
    catch { if ($_.Exception.Message -notmatch 'Missing bundled import') { throw } }
    Set-Content -LiteralPath (Join-Path $app 'missing.mjs') -Value 'export const ready = true;'
    Assert-KinodeMailLocalImports $app
    $before = Get-KinodeMailSourceFingerprint $app
    Set-Content -LiteralPath (Join-Path $app 'missing.mjs') -Value 'export const ready = false;'
    $after = Get-KinodeMailSourceFingerprint $app
    if ($before -eq $after) { throw 'A source edit did not change the payload fingerprint.' }
    $dependencies = Join-Path $app 'node_modules'
    New-Item -ItemType Directory -Path $dependencies | Out-Null
    Set-Content -LiteralPath (Join-Path $dependencies 'cache.js') -Value 'generated dependency'
    if ($after -ne (Get-KinodeMailSourceFingerprint $app)) { throw 'Generated dependencies changed the source fingerprint.' }
    $source = Join-Path $PSScriptRoot '..\hmailserver\webmail'
    $staged = Join-Path $root 'staged-app'
    New-Item -ItemType Directory -Path $staged | Out-Null
    Get-ChildItem -LiteralPath $source -File -Filter '*.js' | Copy-Item -Destination $staged
    Get-ChildItem -LiteralPath $source -File -Filter '*.ps1' | Copy-Item -Destination $staged
    foreach ($name in @('package.json', 'package-lock.json', 'LICENSE', 'README.md')) {
        Copy-Item -LiteralPath (Join-Path $source $name) -Destination $staged
    }
    Copy-Item -LiteralPath (Join-Path $source 'public') -Destination $staged -Recurse
    Assert-KinodeMailLocalImports $staged
    foreach ($name in @('bundled-start.js', 'server.js', 'LICENSE', 'package-lock.json')) {
        if (-not (Test-Path -LiteralPath (Join-Path $staged $name) -PathType Leaf)) { throw "Missing staged asset: $name" }
    }
    foreach ($license in @('License.rtf', 'KinodeMail-WinSW-LICENSE.txt')) {
        if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "..\hmailserver\installation\$license") -PathType Leaf)) { throw "Missing installer license: $license" }
    }
    $existing = Join-Path $root 'existing-payload'
    New-Item -ItemType Directory -Path $existing | Out-Null
    Set-Content -LiteralPath (Join-Path $existing 'keep.txt') -Value 'old payload'
    $oldPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $rejected = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'stage-kinode-mail.ps1') -PayloadDir $existing 2>&1 | Out-String
        $stageExit = $LASTEXITCODE
    } finally { $ErrorActionPreference = $oldPreference }
    if ($stageExit -eq 0 -or $rejected -notmatch 'staging directory already exists' -or
        -not (Test-Path -LiteralPath (Join-Path $existing 'keep.txt'))) { throw 'An existing payload was not rejected without modification.' }
    $global:LASTEXITCODE = 0
    Write-Output 'Kinode Mail import and fingerprint checks passed.'
} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}

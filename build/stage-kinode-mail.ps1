# Stages a complete, offline Kinode Mail payload for the Inno Setup installer.
# The in-repo webmail source supplies application code. The two runtime downloads are
# fixed to audited releases and checked before anything enters the payload.
[CmdletBinding()]
param(
    [string]$WebmailSource,
    [string]$PayloadDir
)

$ErrorActionPreference = 'Stop'
if (-not $WebmailSource) { $WebmailSource = Join-Path $PSScriptRoot '..\hmailserver\webmail' }
if (-not $PayloadDir) { $PayloadDir = Join-Path $PSScriptRoot '..\hmailserver\installation\KinodeMailPayload' }
$nodeVersion = '22.24.0'
$nodeArchiveName = "node-v$nodeVersion-win-x64.zip"
$nodeSha256 = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$winswVersion = '2.12.0'
$winswSha256 = 'b5066b7bbdfba1293e5d15cda3caaea88fbeab35bd5b38c41c913d492aadfc4f'

function Get-VerifiedDownload([string]$Uri, [string]$ExpectedSha256, [string]$Name) {
    $cacheDir = Join-Path ([IO.Path]::GetTempPath()) 'KinodeMailBuildDownloads'
    New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
    $file = Join-Path $cacheDir $Name
    if (-not (Test-Path -LiteralPath $file)) {
        Invoke-WebRequest -Uri $Uri -OutFile $file -UseBasicParsing
    }
    $actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $ExpectedSha256) {
        throw "SHA-256 mismatch for $Name. Expected $ExpectedSha256, got $actual. Delete the cached file and retry."
    }
    return $file
}

$source = [IO.Path]::GetFullPath($WebmailSource)
$payload = [IO.Path]::GetFullPath($PayloadDir)
if (-not (Test-Path -LiteralPath (Join-Path $source 'bundled-start.js'))) {
    throw "Kinode Mail source is missing bundled-start.js at $source."
}
if (-not (Test-Path -LiteralPath (Join-Path $source 'package-lock.json'))) {
    throw "Kinode Mail source is incomplete at $source."
}
if (Test-Path -LiteralPath $payload) {
    throw "The staging directory already exists: $payload. Build from a clean checkout or remove that exact generated directory."
}
. (Join-Path $PSScriptRoot 'kinode-mail-source-fingerprint.ps1')
$sourceFingerprint = Get-KinodeMailSourceFingerprint $source

$nodeArchive = Get-VerifiedDownload "https://nodejs.org/dist/v$nodeVersion/$nodeArchiveName" $nodeSha256 $nodeArchiveName
$winswBinary = Get-VerifiedDownload "https://github.com/winsw/winsw/releases/download/v$winswVersion/WinSW.NET461.exe" $winswSha256 "WinSW.NET461-$winswVersion.exe"

$appDir = Join-Path $payload 'app'
$runtimeDir = Join-Path $payload 'runtime'
New-Item -ItemType Directory -Force -Path $appDir, $runtimeDir | Out-Null

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($nodeArchive)
try {
    foreach ($name in @('node.exe', 'LICENSE')) {
        $entryName = "$($nodeArchiveName.Substring(0, $nodeArchiveName.Length - 4))/$name"
        $entry = $archive.Entries | Where-Object { $_.FullName -eq $entryName } | Select-Object -First 1
        if (-not $entry) { throw "The verified Node archive has no $entryName entry." }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $runtimeDir $name), $true)
    }
} finally {
    $archive.Dispose()
}

Get-ChildItem -LiteralPath $source -File -Filter '*.js' | Copy-Item -Destination $appDir
Get-ChildItem -LiteralPath $source -File -Filter '*.ps1' | Copy-Item -Destination $appDir
foreach ($name in @('package.json', 'package-lock.json', 'LICENSE', 'README.md')) {
    Copy-Item -LiteralPath (Join-Path $source $name) -Destination $appDir
}
Copy-Item -LiteralPath (Join-Path $source 'public') -Destination $appDir -Recurse
Copy-Item -LiteralPath (Join-Path $source 'docs') -Destination $appDir -Recurse
Copy-Item -LiteralPath (Join-Path $source 'installers') -Destination $appDir -Recurse
. (Join-Path $PSScriptRoot 'check-kinode-mail-imports.ps1')
Assert-KinodeMailLocalImports $appDir

$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { throw 'npm.cmd is required on the build runner to install locked production dependencies.' }
Push-Location $appDir
try {
    & $npm.Source ci --omit=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}

Copy-Item -LiteralPath $winswBinary -Destination (Join-Path $payload 'KinodeMail.exe')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\hmailserver\installation\KinodeMail.xml') -Destination $payload
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\hmailserver\installation\KinodeMail-WinSW-LICENSE.txt') -Destination $payload

foreach ($required in @('KinodeMail.exe', 'KinodeMail.xml', 'KinodeMail-WinSW-LICENSE.txt', 'runtime\node.exe', 'runtime\LICENSE', 'app\LICENSE', 'app\bundled-start.js', 'app\bundled-hmail.ps1', 'app\empty-hmail-folder.ps1', 'app\server.js', 'app\node_modules\express\package.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $payload $required))) { throw "Incomplete Kinode Mail payload: $required" }
}
if ($sourceFingerprint -ne (Get-KinodeMailSourceFingerprint $source)) { throw 'Kinode Mail source changed while staging. Discard the generated payload and retry.' }
Set-Content -LiteralPath (Join-Path $payload 'source-fingerprint.iss') -Value "#define KINODE_MAIL_STAGED_FINGERPRINT `"$sourceFingerprint`"" -Encoding Ascii
Write-Output "Staged Kinode Mail at $payload"

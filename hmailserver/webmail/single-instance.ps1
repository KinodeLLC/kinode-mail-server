param(
  [string]$Directory,
  [switch]$CheckDirectory
)

$ErrorActionPreference = 'Stop'
if ($CheckDirectory) {
  try {
    if (-not $Directory) { throw 'Missing data directory.' }
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $trusted = @('S-1-5-18', 'S-1-5-32-544')
    # LocalService and NetworkService are shared by unrelated services.
    if ($identity.User.Value -notin @('S-1-5-19', 'S-1-5-20')) { $trusted += $identity.User.Value }
    $ownerTrusted = @($trusted) + @('S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
    foreach ($group in $identity.Groups) {
      if ($group.Value -like 'S-1-5-80-*') { $trusted += $group.Value }
    }
    try {
      $serviceSid = (New-Object Security.Principal.NTAccount('NT SERVICE', 'KinodeMail')).Translate([Security.Principal.SecurityIdentifier]).Value
      $trusted += $serviceSid
    } catch { }
    $ownerTrusted += $trusted
    $ownerTrusted += @(Get-LocalGroupMember -SID 'S-1-5-32-544' | ForEach-Object { $_.SID.Value })
    $first = $true
    for ($item = New-Object IO.DirectoryInfo($Directory); $null -ne $item; $item = $item.Parent) {
      if (-not $item.Exists -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw 'The data directory path is missing or contains a reparse point.'
      }
      $acl = $item.GetAccessControl()
      if ($ownerTrusted -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value) {
        throw 'The data directory path has an untrusted owner.'
      }
      # The data directory must not let another identity open or replace the lock.
      # Ancestors only need to prevent replacement of the path beneath them.
      $danger = if ($first) { 0xD0157L } else { 0xD0040L }
      foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow) { continue }
        if ($trusted -contains $rule.IdentityReference.Value) { continue }
        if (-not $first -and ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) { continue }
        if (([int64]$rule.FileSystemRights -band $danger) -ne 0) {
          throw 'The data directory path grants another identity access to the lock file or directory.'
        }
      }
      $first = $false
    }
    $lockPath = Join-Path $Directory '.single-instance-lock'
    if (Test-Path -LiteralPath $lockPath) {
      $lockItem = Get-Item -LiteralPath $lockPath -Force
      if ($lockItem.PSIsContainer -or ($lockItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw 'The data directory lock is not a regular file.'
      }
      $lockAcl = [IO.File]::GetAccessControl($lockPath)
      if ($ownerTrusted -notcontains $lockAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value) {
        throw 'The data directory lock has an untrusted owner.'
      }
      foreach ($rule in $lockAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow) { continue }
        if ($trusted -contains $rule.IdentityReference.Value) { continue }
        if (([int64]$rule.FileSystemRights -band 0xD0117L) -ne 0) {
          throw 'The data directory lock grants another identity access.'
        }
      }
    }
    exit 0
  } catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
  }
}
$encodedDirectory = [Console]::In.ReadLine()
if (-not $encodedDirectory) { throw 'Missing data directory.' }
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$Directory = $utf8.GetString([Convert]::FromBase64String($encodedDirectory))
$lockPath = Join-Path $Directory '.single-instance-lock'
$lock = [IO.File]::Open($lockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::ReadWrite)
try {
  $lock.Lock(0, 1)
} catch [IO.IOException] {
  $lock.Dispose()
  if (([int]$_.Exception.HResult -band 0xFFFF) -ne 33) { throw }
  [Console]::Out.WriteLine('BUSY')
  exit 3
}

try {
  [Console]::Out.WriteLine('READY')
  [Console]::Out.Flush()
  while ($null -ne [Console]::In.ReadLine()) { }
} finally {
  $lock.Unlock(0, 1)
  $lock.Dispose()
}

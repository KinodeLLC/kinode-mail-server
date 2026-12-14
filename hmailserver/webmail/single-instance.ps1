param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-f0-9]{64}$')]
  [string]$Key
)

$created = $false
$mutex = [System.Threading.Mutex]::new($true, "Global\KinodeMail-$Key", [ref]$created)
if (-not $created) {
  [Console]::Out.WriteLine('BUSY')
  $mutex.Dispose()
  exit 3
}

try {
  [Console]::Out.WriteLine('READY')
  [Console]::Out.Flush()
  while ($null -ne [Console]::In.ReadLine()) { }
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}

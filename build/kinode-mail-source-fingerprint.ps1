function Get-KinodeMailSourceFingerprint([string]$SourceDir) {
    $root = [IO.Path]::GetFullPath($SourceDir).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($SourceDir)
    $records = New-Object 'System.Collections.Generic.List[string]'
    while ($pending.Count -gt 0) {
        foreach ($item in Get-ChildItem -LiteralPath $pending.Pop() -Force) {
            if ($item.PSIsContainer) {
                if ($item.Name -notin @('.git', 'node_modules', 'data')) { $pending.Push($item.FullName) }
            } elseif ($item.Name -ne '.git') {
                $relative = $item.FullName.Substring($root.Length).Replace('\', '/')
                $hash = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
                $records.Add("$relative`0$hash`n")
            }
        }
    }
    $sorted = $records.ToArray()
    [Array]::Sort($sorted, [StringComparer]::Ordinal)
    $bytes = [Text.Encoding]::UTF8.GetBytes([string]::Concat($sorted))
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Assert-KinodeMailLocalImports([string]$AppDir) {
    $root = [IO.Path]::GetFullPath($AppDir).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
    $files = @(Get-ChildItem -LiteralPath $AppDir -File | Where-Object { $_.Extension -in @('.js', '.mjs') })
    $public = Join-Path $AppDir 'public'
    if (Test-Path -LiteralPath $public) {
        $files += @(Get-ChildItem -LiteralPath $public -Recurse -File | Where-Object { $_.Extension -in @('.js', '.mjs') })
    }
    $pattern = '(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["''](\.[^"'']+)["'']'
    foreach ($file in $files) {
        $text = Get-Content -LiteralPath $file.FullName -Raw
        foreach ($match in [regex]::Matches($text, $pattern)) {
            $specifier = ($match.Groups[1].Value -split '[?#]', 2)[0]
            $resolved = [IO.Path]::GetFullPath((Join-Path $file.DirectoryName $specifier))
            if (-not $resolved.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or
                -not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
                throw "Missing bundled import '$($match.Groups[1].Value)' from $($file.FullName)"
            }
        }
    }
}

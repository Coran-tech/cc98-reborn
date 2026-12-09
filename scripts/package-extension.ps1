param(
  [string]$OutputDirectory = "dist",
  [Alias("PreRelease")]
  [switch]$TestBuild,
  [switch]$EdgeStore,
  [switch]$ChromeStore,
  [ValidatePattern('^v[0-9]+(?:\.[0-9]+){1,3}$')]
  [string]$EdgeSemanticSourceRef,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')]
  [string]$Build
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
if (($EdgeStore -and $TestBuild) -or ($ChromeStore -and ($EdgeStore -or $TestBuild))) {
  throw 'Choose only one of -PreRelease, -ChromeStore and -EdgeStore'
}
if ($Build -and -not $TestBuild) { throw '-Build requires -TestBuild' }
if ($EdgeSemanticSourceRef -and -not $EdgeStore) { throw '-EdgeSemanticSourceRef requires -EdgeStore' }
if ($TestBuild -and -not $Build) { $Build = Get-Date -Format 'yyyyMMdd.HHmmss' }
$dist = Join-Path $root $OutputDirectory
$buildDir = if ($ChromeStore) { "chrome-mv3-chrome-store" } else { "chrome-mv3" }
$built = Join-Path $dist $buildDir
$builtManifestPath = Join-Path $built "manifest.json"
if (-not (Test-Path -LiteralPath $builtManifestPath)) {
  $command = if ($ChromeStore) { 'pnpm run build:chrome-store' } else { 'pnpm build' }
  throw "Built extension not found at $built. Run '$command' first."
}
$stagedManifest = [IO.File]::ReadAllText($builtManifestPath)
$builtManifest = $stagedManifest | ConvertFrom-Json
$version = $builtManifest.version
$sourceVersion = (Get-Content -LiteralPath (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json).version
if ($version -ne $sourceVersion) {
  throw "Built extension version $version does not match source version $sourceVersion. Rebuild before packaging."
}
$githubPermission = 'https://api.github.com/repos/Coran-tech/cc98-reborn/releases*'
if ($ChromeStore) {
  if ($builtManifest.host_permissions -match '^https://(?:api\.github\.com|github\.com|gh-proxy\.com)/') {
    throw 'The Chrome store candidate must not request GitHub updater permissions.'
  }
} elseif ($builtManifest.host_permissions -notcontains $githubPermission) {
  throw 'The default build must include GitHub update checking. Run pnpm build before packaging.'
}
# Keep the installed test directory mounted under its legacy path.
$unpackedName = if ($TestBuild) { "cc98-reborn-beta" } elseif ($ChromeStore) { "cc98-reborn-$version-chrome" } elseif ($EdgeStore) { "cc98-reborn-$version-edge" } else { "cc98-reborn-$version" }
$packageName = "$unpackedName.zip"
$zipPath = Join-Path $dist $packageName
$publishedStage = Join-Path $dist $unpackedName
$stage = if ($TestBuild) { Join-Path $dist '.cc98-reborn-beta-staging' } else { $publishedStage }

New-Item -ItemType Directory -Force -Path $dist | Out-Null
$distFull = [System.IO.Path]::GetFullPath($dist)
$stageFull = [System.IO.Path]::GetFullPath($stage)
if (-not $stageFull.StartsWith($distFull + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Package stage must remain inside the output directory: $stageFull"
}
if (Test-Path $zipPath) {
  Remove-Item $zipPath -Force
}
if (Test-Path $stage) {
  if ((Get-Item -LiteralPath $stage -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
    throw "Refusing to remove linked package stage: $stageFull"
  }
  Remove-Item $stage -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $stage | Out-Null

if (-not $EdgeStore) {
  # Ship the deployable source with the extension so the manual download does
  # not depend on a repository path or a separately published release asset.
  & (Join-Path $PSScriptRoot 'package-semantic-lab.ps1') -OutputDirectory $OutputDirectory
  Copy-Item -LiteralPath (Join-Path $dist 'cc98-semantic-lab.zip') -Destination (Join-Path $root 'assets/semantic-lab.zip') -Force
  # The WXT build ran before this archive existed, so place the fresh copy in the
  # build output too; the staged extension is copied from there below.
  $builtAssets = Join-Path $built 'assets'
  New-Item -ItemType Directory -Force -Path $builtAssets | Out-Null
  Copy-Item -LiteralPath (Join-Path $dist 'cc98-semantic-lab.zip') -Destination (Join-Path $builtAssets 'semantic-lab.zip') -Force
}

# The WXT build already contains manifest.json, images, assets, the generated
# popup and the content/background bundles. Copy it as-is, except the manifest
# which receives the optional pre-release label below.
Get-ChildItem -LiteralPath $built -Force | Where-Object { $_.Name -ne "manifest.json" } | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $stage $_.Name) -Recurse
}

@("README.md", "CHANGELOG.md", "LICENSE", "PRIVACY.md") | ForEach-Object {
  $source = Join-Path $root $_
  if (Test-Path $source) { Copy-Item -LiteralPath $source -Destination $stage }
}

if ($EdgeStore) {
  # The optional service runs separately. Edge gets a normal user-opened
  # link to its matching deployment sources, not a nested installer archive.
  $lab = Join-Path $stage 'assets/semantic-lab.zip'
  if (Test-Path -LiteralPath $lab) { Remove-Item -LiteralPath $lab -Force }
  $settings = Join-Path $stage 'popup/semantic-settings.html'
  $html = [IO.File]::ReadAllText($settings)
  $marker = 'id="semantic-download"'
  if ($html.IndexOf($marker) -lt 0 -or $html.IndexOf($marker) -ne $html.LastIndexOf($marker)) {
    throw 'Expected a single deployment control in semantic settings'
  }
  $sourceRef = if ($EdgeSemanticSourceRef) { $EdgeSemanticSourceRef } else { "v$version" }
  $sourceUrl = "https://github.com/Coran-tech/cc98-reborn/tree/$sourceRef/experiments/semantic-lab"
  $html = $html.Replace($marker, ('{0} data-source-url="{1}"' -f $marker, $sourceUrl))
  [IO.File]::WriteAllText($settings, $html, [Text.UTF8Encoding]::new($false))
  if (Get-ChildItem -LiteralPath $stage -Recurse -File | Where-Object { $_.Extension -in '.zip','.7z','.rar','.gz','.tgz','.tar','.crx' }) {
    throw 'The Edge store package cannot contain a nested archive'
  }
}

$stagedManifestPath = Join-Path $stage 'manifest.json'
if ($TestBuild) {
  $builtManifest | Add-Member -NotePropertyName version_name -NotePropertyValue "pre-release $version (build $Build)" -Force
  $stagedManifest = $builtManifest | ConvertTo-Json -Depth 100 -Compress
} else {
  if ($builtManifest.PSObject.Properties['version_name']) {
    throw 'Release manifest must not contain version_name'
  }
  if ($EdgeStore) {
    # Partner Center assigns the store ID; keep the development key in other builds.
    $builtManifest.PSObject.Properties.Remove('key')
    $stagedManifest = $builtManifest | ConvertTo-Json -Depth 100 -Compress
  }
}
[IO.File]::WriteAllText($stagedManifestPath, $stagedManifest, [Text.UTF8Encoding]::new($false))

$releasePaths = Get-ChildItem -Force -Path $stage | ForEach-Object { $_.FullName }
Compress-Archive -Path $releasePaths -DestinationPath $zipPath -CompressionLevel Optimal
if ($TestBuild) {
  $publishedFull = [IO.Path]::GetFullPath($publishedStage)
  if (-not $publishedFull.StartsWith($distFull + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Beta directory leaves output root' }
  New-Item -ItemType Directory -Force -Path $publishedStage | Out-Null
  $links = @(Get-Item -LiteralPath $publishedStage -Force; Get-ChildItem -LiteralPath $publishedStage -Recurse -Force) | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }
  if ($links) { throw 'Refusing linked paths inside the fixed beta directory' }
  # Keep the directory itself mounted. Replace runtime files in place, prune
  # stale build files, and write the manifest last so Reload sees a full build.
  $builtFiles = @(Get-ChildItem -LiteralPath $stage -Recurse -File -Force)
  foreach ($file in $builtFiles | Where-Object { $_.FullName -ne $stagedManifestPath }) {
    $relative = $file.FullName.Substring($stageFull.Length + 1)
    $target = Join-Path $publishedStage $relative
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
    Copy-Item -LiteralPath $file.FullName -Destination $target -Force
  }
  foreach ($file in Get-ChildItem -LiteralPath $publishedStage -Recurse -File -Force) {
    $relative = $file.FullName.Substring($publishedFull.Length + 1)
    if (-not (Test-Path -LiteralPath (Join-Path $stage $relative) -PathType Leaf)) { Remove-Item -LiteralPath $file.FullName -Force }
  }
  Copy-Item -LiteralPath $stagedManifestPath -Destination (Join-Path $publishedStage 'manifest.json') -Force
  Remove-Item -LiteralPath $stageFull -Recurse -Force
}
Write-Host "Packaged $zipPath"
Write-Host "Unpacked extension $publishedStage"

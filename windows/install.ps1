# install.ps1 - post-extract setup for the Windows self-extracting installer.
#
# Detects DeepSeek Harness and cloudflared first. Only offers installs for
# missing pieces. Per-user paths under LOCALAPPDATA and USERPROFILE need no
# admin rights; elevation is requested only if the official DeepSeek Harness
# installer needs it.

param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\dsh-cf-ztna-helper'),
  [string]$BundledCloudflared = '',
  [string]$PluginDir = '',
  [string]$ExpectedSha256 = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$DshInstallerUrl = 'https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe'
$DshPinnedVersion = '0.4.0-rc.2'
$DshPinnedSha512 = '52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154'
$CloudflaredPinnedVersion = '2026.12.2'
$CloudflaredPinnedSha256 = @{
  'cloudflared-windows-amd64.exe' = '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'
  'cloudflared-windows-386.exe' = '017709a6d7e6bebb1e6691a0e856002a78ba1431531a31495ce85a04c69305b1'
}

function Write-Step([string]$Message) {
  Write-Host "[dsh-cf-ztna-helper] $Message"
}

function Show-Prompt([string]$Title, [string]$Message) {
  if ($DryRun) {
    Write-Step "[dry-run] prompt: $Title - $Message -> Yes"
    return 'Yes'
  }
  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
    $answer = [System.Windows.Forms.MessageBox]::Show($Message, $Title, [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Question)
    return $answer.ToString()
  } catch {
    $answer = Read-Host "$Title - $Message [Y/n]"
    if ([string]::IsNullOrWhiteSpace($answer) -or $answer -match '^[Yy]') { return 'Yes' }
    return 'No'
  }
}

function Show-Info([string]$Title, [string]$Message) {
  if ($DryRun) {
    Write-Step "[dry-run] info: $Title - $Message"
    return
  }
  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
    [void][System.Windows.Forms.MessageBox]::Show($Message, $Title, [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
  } catch {
    Write-Host "$Title - $Message"
  }
}

function Test-Admin {
  try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch {
    return $false
  }
}

function Find-DshCli {
  $found = @()
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_CLI)) {
    $cmd = Get-Command $env:DSH_CLI -ErrorAction SilentlyContinue
    if ($null -ne $cmd) {
      foreach ($value in @($cmd.Source, $cmd.Path, $cmd.Name)) {
        if (-not [string]::IsNullOrWhiteSpace($value)) { $found += $value }
      }
    } elseif (Test-Path -LiteralPath $env:DSH_CLI -PathType Leaf) {
      $found += $env:DSH_CLI
    }
  }
  foreach ($name in @('dsh', 'dsh.cmd', 'dsh.exe')) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($null -ne $cmd) {
      foreach ($value in @($cmd.Source, $cmd.Path, $cmd.Name)) {
        if (-not [string]::IsNullOrWhiteSpace($value)) { $found += $value }
      }
    }
  }
  foreach ($candidate in $found) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  }

  $roots = @()
  $localAppData = [Environment]::GetEnvironmentVariable('LOCALAPPDATA')
  $programFiles = [Environment]::GetEnvironmentVariable('ProgramFiles')
  $programFilesX86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
  $userProfile = [Environment]::GetEnvironmentVariable('USERPROFILE')
  if (-not [string]::IsNullOrWhiteSpace($localAppData)) {
    $roots += @(
      (Join-Path $localAppData 'Programs\DeepSeek Harness'),
      (Join-Path $localAppData 'DeepSeek Harness'),
      (Join-Path $localAppData 'Programs\deepseek-harness'),
      (Join-Path $localAppData 'deepseek-harness')
    )
  }
  if (-not [string]::IsNullOrWhiteSpace($programFiles)) {
    $roots += (Join-Path $programFiles 'DeepSeek Harness')
  }
  if (-not [string]::IsNullOrWhiteSpace($programFilesX86)) {
    $roots += (Join-Path $programFilesX86 'DeepSeek Harness')
  }
  if (-not [string]::IsNullOrWhiteSpace($userProfile)) {
    $roots += @(
      (Join-Path $userProfile '.local\bin'),
      (Join-Path $userProfile 'AppData\Local\Programs\DeepSeek Harness')
    )
  }
  $relative = @(
    'dsh.cmd',
    'dsh.exe',
    'bin\dsh.cmd',
    'bin\dsh.exe',
    'resources\runtime\cli\bin\dsh.cmd',
    'resources\runtime\cli\bin\dsh.exe',
    'resources\cli\bin\dsh.cmd',
    'resources\cli\bin\dsh.exe',
    'resources\app.asar.unpacked\cli\bin\dsh.cmd',
    'resources\app.asar.unpacked\cli\bin\dsh.exe'
  )
  foreach ($root in $roots) {
    if ([string]::IsNullOrWhiteSpace($root) -or -not (Test-Path -LiteralPath $root -PathType Container)) { continue }
    foreach ($rel in $relative) {
      $candidate = Join-Path $root $rel
      if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    }
    $nested = Get-ChildItem -LiteralPath $root -Filter 'dsh*' -File -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^dsh(\.cmd|\.exe|\.ps1)?$' } |
      Select-Object -First 1
    if ($null -ne $nested) { return $nested.FullName }
  }
  return $null
}

function Test-DshInstalled {
  if ($null -ne (Find-DshCli)) { return $true }
  $dshHome = $env:DSH_HOME
  if ([string]::IsNullOrWhiteSpace($dshHome)) {
    $userProfile = [Environment]::GetEnvironmentVariable('USERPROFILE')
    if (-not [string]::IsNullOrWhiteSpace($userProfile)) {
      $dshHome = Join-Path $userProfile '.dsh'
    }
  }
  if (-not [string]::IsNullOrWhiteSpace($dshHome) -and (Test-Path -LiteralPath (Join-Path $dshHome 'profiles') -PathType Container)) {
    return $true
  }
  $localAppData = [Environment]::GetEnvironmentVariable('LOCALAPPDATA')
  if (-not [string]::IsNullOrWhiteSpace($localAppData)) {
    foreach ($dir in @(
      (Join-Path $localAppData 'Programs\DeepSeek Harness'),
      (Join-Path $localAppData 'DeepSeek Harness'),
      (Join-Path $localAppData 'Programs\deepseek-harness')
    )) {
      if (Test-Path -LiteralPath $dir -PathType Container) { return $true }
    }
  }
  return $false
}

function Find-Cloudflared {
  $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($null -ne $cmd) {
    foreach ($value in @($cmd.Source, $cmd.Path, $cmd.Name)) {
      if (-not [string]::IsNullOrWhiteSpace($value) -and (Test-Path -LiteralPath $value -PathType Leaf)) {
        return $value
      }
    }
  }
  $candidates = @()
  $userProfile = [Environment]::GetEnvironmentVariable('USERPROFILE')
  $localAppData = [Environment]::GetEnvironmentVariable('LOCALAPPDATA')
  $programFiles = [Environment]::GetEnvironmentVariable('ProgramFiles')
  $programFilesX86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
  if (-not [string]::IsNullOrWhiteSpace($userProfile)) {
    $candidates += (Join-Path $userProfile '.local\bin\cloudflared.exe')
  }
  if (-not [string]::IsNullOrWhiteSpace($localAppData)) {
    $candidates += @(
      (Join-Path $localAppData 'Programs\dsh-cf-ztna-helper\cloudflared.exe'),
      (Join-Path $localAppData 'dsh-cf-ztna-helper\cloudflared.exe'),
      (Join-Path $localAppData 'Programs\cloudflared\cloudflared.exe')
    )
  }
  if (-not [string]::IsNullOrWhiteSpace($programFiles)) {
    $candidates += (Join-Path $programFiles 'Cloudflare\Cloudflared\cloudflared.exe')
  }
  if (-not [string]::IsNullOrWhiteSpace($programFilesX86)) {
    $candidates += (Join-Path $programFilesX86 'Cloudflare\Cloudflared\cloudflared.exe')
  }
  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  }
  return $null
}

function Add-UserPath([string]$Dir) {
  $normalized = $Dir.TrimEnd('\')
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  $parts = @()
  if (-not [string]::IsNullOrWhiteSpace($current)) {
    $parts = $current -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
  }
  if ($parts -notcontains $normalized) {
    $newPath = if (-not [string]::IsNullOrWhiteSpace($current)) { "$current;$normalized" } else { $normalized }
    if ($DryRun) {
      Write-Step "[dry-run] add $normalized to user PATH"
    } else {
      [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    }
  }
  if ($env:Path -notlike "*$normalized*") {
    $env:Path = "$env:Path;$normalized"
  }
}

function Test-PinnedCloudflaredHash([string]$Hash) {
  if ([string]::IsNullOrWhiteSpace($Hash)) { return $false }
  $normalized = $Hash.ToLowerInvariant()
  foreach ($pinned in $CloudflaredPinnedSha256.Values) {
    if ($normalized -eq $pinned.ToLowerInvariant()) { return $true }
  }
  return $false
}

function Install-BundledCloudflared {
  $source = $BundledCloudflared
  if ([string]::IsNullOrWhiteSpace($source)) {
    $source = Join-Path $InstallDir 'cloudflared.exe'
  }
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
    throw "Bundled cloudflared was not found at $source."
  }
  $expected = $ExpectedSha256.ToLowerInvariant()
  if (-not [string]::IsNullOrWhiteSpace($expected) -and -not (Test-PinnedCloudflaredHash $expected)) {
    throw "Bundled cloudflared SHA-256 $ExpectedSha256 does not match pinned cloudflared $CloudflaredPinnedVersion. Update windows/install.ps1 and the release workflow together."
  }
  $actual = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
  if (-not [string]::IsNullOrWhiteSpace($expected)) {
    if ($actual -ne $expected) {
      throw "SHA-256 mismatch for bundled cloudflared: expected $ExpectedSha256, got $actual. Aborting."
    }
  } elseif (-not (Test-PinnedCloudflaredHash $actual)) {
    throw "SHA-256 mismatch for bundled cloudflared: got $actual, which is not a pinned cloudflared $CloudflaredPinnedVersion digest. Aborting."
  }
  $target = Join-Path $InstallDir 'cloudflared.exe'
  if ($DryRun) {
    Write-Step "[dry-run] verify bundled cloudflared against pinned $CloudflaredPinnedVersion SHA-256"
    Write-Step "[dry-run] install bundled cloudflared to $target"
    Write-Step "[dry-run] add $InstallDir to user PATH"
    return $target
  }
  if (-not (Test-Path -LiteralPath $InstallDir -PathType Container)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  }
  $sourceFull = (Resolve-Path -LiteralPath $source).Path
  $targetFull = if (Test-Path -LiteralPath $target -PathType Leaf) {
    (Resolve-Path -LiteralPath $target).Path
  } else {
    [System.IO.Path]::GetFullPath($target)
  }
  if ($sourceFull -ne $targetFull) {
    Copy-Item -LiteralPath $source -Destination $target -Force
  }
  $targetHash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
  if (-not [string]::IsNullOrWhiteSpace($expected)) {
    if ($targetHash -ne $expected) {
      throw "SHA-256 mismatch after copying cloudflared."
    }
  } elseif (-not (Test-PinnedCloudflaredHash $targetHash)) {
    throw "SHA-256 mismatch after copying cloudflared."
  }
  Add-UserPath $InstallDir
  Write-Step "Installed cloudflared at $target"
  return $target
}

function Install-DshOfficial {
  $url = $DshInstallerUrl
  if ($DryRun) {
    Write-Step "[dry-run] download official DeepSeek Harness installer from $url"
    Write-Step "[dry-run] verify SHA-512 for pinned DeepSeek Harness $DshPinnedVersion"
    Write-Step '[dry-run] run the official installer silently (/S) as the current user; it auto-closes without launching DeepSeek Harness; ask for elevation only if it fails'
    return
  }
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch {
    # Ignore if the runtime does not expose the legacy TLS switch.
  }
  $tempFile = Join-Path ([System.IO.Path]::GetTempPath()) ('dsh-desktop-' + [Guid]::NewGuid().ToString('N') + '.exe')
  try {
    Write-Step 'Downloading the official DeepSeek Harness Windows installer...'
    Invoke-WebRequest -Uri $url -OutFile $tempFile -UseBasicParsing
    $actualHash = (Get-FileHash -LiteralPath $tempFile -Algorithm SHA512).Hash.ToLowerInvariant()
    if ($actualHash -ne $DshPinnedSha512.ToLowerInvariant()) {
      throw "The official DeepSeek Harness installer did not match the pinned $DshPinnedVersion SHA-512. Refusing to install; review the new official installer and update the pin in windows/install.ps1. Expected $DshPinnedSha512, got $actualHash."
    }
    Write-Step "Verified pinned DeepSeek Harness $DshPinnedVersion SHA-512."
    $process = Start-Process -FilePath $tempFile -ArgumentList '/S' -Wait -PassThru
    if ($process.ExitCode -ne 0) {
      if (-not (Test-Admin)) {
        $answer = Show-Prompt 'Elevation needed' 'The DeepSeek Harness installer did not complete as the current user. Retry with administrator elevation?'
        if ($answer -eq 'Yes') {
          Start-Process -FilePath $tempFile -ArgumentList '/S' -Verb RunAs -Wait
        } else {
          throw "DeepSeek Harness installer exited with code $($process.ExitCode)."
        }
      } else {
        throw "DeepSeek Harness installer exited with code $($process.ExitCode)."
      }
    }
  } finally {
    if (Test-Path -LiteralPath $tempFile -PathType Leaf) {
      Remove-Item -LiteralPath $tempFile -Force -ErrorAction SilentlyContinue
    }
  }
}

function Get-DshHome {
  $dshHome = $env:DSH_HOME
  if ([string]::IsNullOrWhiteSpace($dshHome)) {
    $userProfile = [Environment]::GetEnvironmentVariable('USERPROFILE')
    if (-not [string]::IsNullOrWhiteSpace($userProfile)) {
      $dshHome = Join-Path $userProfile '.dsh'
    }
  }
  return $dshHome
}

function Get-DshProfileName {
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_PROFILE)) { return $env:DSH_PROFILE }
  $dshHome = Get-DshHome
  if (-not [string]::IsNullOrWhiteSpace($dshHome)) {
    if (Test-Path -LiteralPath (Join-Path $dshHome 'profiles\desktop') -PathType Container) { return 'desktop' }
    if (Test-Path -LiteralPath (Join-Path $dshHome 'profiles\web') -PathType Container) { return 'web' }
  }
  return $null
}

function Initialize-DesktopProfile {
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_PROFILE) -and $env:DSH_PROFILE -ne 'desktop') { return }
  $dshHome = Get-DshHome
  if ([string]::IsNullOrWhiteSpace($dshHome)) { return }
  $profileDir = Join-Path $dshHome 'profiles\desktop'
  $manifestPath = Join-Path $profileDir 'package.json'
  $patchPath = Join-Path $profileDir 'cordis.patch.yml'
  $workspacePath = Join-Path $profileDir 'pnpm-workspace.yaml'
  if ((Test-Path -LiteralPath $manifestPath -PathType Leaf) -and (Test-Path -LiteralPath $patchPath -PathType Leaf) -and (Test-Path -LiteralPath $workspacePath -PathType Leaf)) { return }
  if ($DryRun) {
    Write-Step "[dry-run] initialize desktop profile at $profileDir"
    return
  }
  New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    # Mirrors the Desktop app's fresh-profile initProfile for the pinned DSH version.
    $manifestText = @'
{
  "name": "dsh-profile-desktop",
  "private": true,
  "dependencies": {},
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@deepseek-ai/dsh-desktop-host"
      ]
    }
  }
}
'@
    [System.IO.File]::WriteAllText($manifestPath, $manifestText + "`n", ([System.Text.UTF8Encoding]::new($false)))
  }
  if (-not (Test-Path -LiteralPath $patchPath -PathType Leaf)) {
    $patchText = @'
# Your patch layer for this dsh profile, applied after every bundle layer:
# a top-level YAML array of loader patch entries (id-targeted config
# overrides, disables, and insert lists; `!!js` expressions allowed).
[]
'@
    [System.IO.File]::WriteAllText($patchPath, $patchText + "`n", ([System.Text.UTF8Encoding]::new($false)))
  }
  if (-not (Test-Path -LiteralPath $workspacePath -PathType Leaf)) {
    $workspaceText = @'
packages:
  - .

nodeLinker: hoisted
autoInstallPeers: false
'@
    [System.IO.File]::WriteAllText($workspacePath, $workspaceText + "`n", ([System.Text.UTF8Encoding]::new($false)))
  }
  Write-Step "Initialized desktop profile at $profileDir"
}

function Install-Plugin {
  $dshCli = Find-DshCli
  if ($null -eq $dshCli) {
    Show-Info 'DeepSeek Harness CLI not found' 'DeepSeek Harness is present, but the dsh command was not found. Open DeepSeek Harness and choose Application menu -> Manage dsh Command -> Install, then rerun this installer.'
    return $false
  }
  Initialize-DesktopProfile
  $profileName = Get-DshProfileName
  if ([string]::IsNullOrWhiteSpace($profileName)) {
    Show-Info 'DeepSeek Harness profile not found' 'No DeepSeek Harness profile was found under DSH_HOME. Launch DeepSeek Harness once, then rerun this installer.'
    return $false
  }
  $pluginSource = $PluginDir
  if ([string]::IsNullOrWhiteSpace($pluginSource)) { $pluginSource = $InstallDir }
  $requiredFiles = @(
    'package.json',
    'cordis.patch.yml',
    'lib\index.js',
    'lib\client.js',
    'locale\en.json',
    'plugin\llm-pi-ai.mjs',
    'plugin\cloudflare-ztna.mjs'
  )
  $missing = @()
  foreach ($relative in $requiredFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $pluginSource $relative) -PathType Leaf)) {
      $missing += $relative
    }
  }
  if ($missing.Count -gt 0) {
    throw "Plugin source at $pluginSource is incomplete (missing: $($missing -join ', ')). Reinstall with the current Windows installer so lib, locale, plugin, and patches are present, then rerun setup."
  }
  $pluginSpec = 'file:' + ($pluginSource -replace '\\', '/')
  if ($DryRun) {
    Write-Step "[dry-run] $dshCli plugin --profile $profileName add $pluginSpec"
    return $true
  }
  Write-Step "Installing plugin into DSH profile '$profileName'..."
  & $dshCli plugin --profile $profileName add $pluginSpec
  $exitCode = $LASTEXITCODE
  if ($null -ne $exitCode -and $exitCode -ne 0) {
    throw "DSH plugin install failed with exit code $exitCode."
  }
  $dshHome = Get-DshHome
  if (-not [string]::IsNullOrWhiteSpace($dshHome)) {
    $installedIndex = Join-Path $dshHome "profiles\$profileName\node_modules\@Kinsman4249\dsh-cf-ztna-helper\lib\index.js"
    if (-not (Test-Path -LiteralPath $installedIndex -PathType Leaf)) {
      throw "DSH plugin install finished but $installedIndex is missing. Rerun the current Windows installer or reinstall the plugin."
    }
  }
  return $true
}

Write-Step 'dsh-cf-ztna-helper Windows installer'
Write-Step "Install directory: $InstallDir"
$isAdmin = Test-Admin
Write-Step "Running as administrator: $isAdmin"

$dshCli = Find-DshCli
$dshInstalled = Test-DshInstalled
$cloudflared = Find-Cloudflared
$bundledPath = $BundledCloudflared
if ([string]::IsNullOrWhiteSpace($bundledPath)) {
  $bundledPath = Join-Path $InstallDir 'cloudflared.exe'
}
if ($null -ne $cloudflared -and (Test-Path -LiteralPath $bundledPath -PathType Leaf)) {
  try {
    if ((Resolve-Path -LiteralPath $cloudflared).Path -eq (Resolve-Path -LiteralPath $bundledPath).Path) {
      $cloudflared = $null
    }
  } catch {
    # Treat an unresolved bundled path as not installed yet.
  }
}

Write-Step "DeepSeek Harness: $(if ($dshInstalled) { 'found' } else { 'not found' })"
if ($null -ne $dshCli) { Write-Step "DSH CLI: $dshCli" }
Write-Step "cloudflared: $(if ($null -ne $cloudflared) { $cloudflared } else { 'not found' })"

if (-not $dshInstalled) {
  $answer = Show-Prompt 'DeepSeek Harness not found' 'DeepSeek Harness was not found. Download and install the official Windows installer from download.deepseek.com now?'
  if ($answer -eq 'Yes') {
    Install-DshOfficial
    $dshCli = Find-DshCli
    $dshInstalled = Test-DshInstalled
  } else {
    Write-Step 'Skipping DeepSeek Harness installation.'
  }
} else {
  Write-Step 'Using existing DeepSeek Harness installation.'
}

if ($null -eq $cloudflared) {
  $answer = Show-Prompt 'cloudflared not found' "cloudflared was not found. Install the bundled portable cloudflared into $InstallDir and add it to the user PATH (no admin needed) now?"
  if ($answer -eq 'Yes') {
    $cloudflared = Install-BundledCloudflared
  } else {
    Write-Step 'Skipping cloudflared installation.'
    if (-not $DryRun -and -not [string]::IsNullOrWhiteSpace($bundledPath) -and (Test-Path -LiteralPath $bundledPath -PathType Leaf)) {
      try {
        $installFull = [System.IO.Path]::GetFullPath($InstallDir)
        $bundledFull = (Resolve-Path -LiteralPath $bundledPath).Path
        if ($bundledFull.StartsWith($installFull, [System.StringComparison]::OrdinalIgnoreCase)) {
          Remove-Item -LiteralPath $bundledFull -Force -ErrorAction SilentlyContinue
        }
      } catch {
        # Best effort; the bundled file is inside the installer's own directory.
      }
    }
  }
} else {
  Write-Step "Using existing cloudflared at $cloudflared"
}

$pluginOk = $false
if ($dshInstalled) {
  try {
    $pluginOk = Install-Plugin
  } catch {
    Show-Info 'Plugin install failed' $_.Exception.Message
    $pluginOk = $false
  }
} else {
  Show-Info 'DeepSeek Harness not installed' "The plugin files are in $InstallDir. Install DeepSeek Harness and the dsh command, then run: dsh plugin --profile <profile> add file:$InstallDir"
}

if ($pluginOk) {
  Show-Info 'dsh-cf-ztna-helper installed' 'Installation complete. Open DeepSeek Harness and retry the Models page fetch. The Cloudflare Access sign-in opens on the first challenged request.'
} elseif ($DryRun) {
  Write-Step '[dry-run] installer script completed.'
}

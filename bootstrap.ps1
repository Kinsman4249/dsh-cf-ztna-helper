# bootstrap.ps1 - Windows one-command setup for @Kinsman4249/dsh-llm-pi-ai-headers.
#
# What it does:
#   1. Detects the Windows architecture.
#   2. Downloads the pinned portable cloudflared release over HTTPS and checks
#      its SHA-256 against the hash pinned below (Cloudflare publishes no release
#      checksums file, so the plugin author pins the hash for each version).
#   3. Installs the binary to %USERPROFILE%\.local\bin\cloudflared.exe (no admin
#      rights, no system-wide changes).
#   4. Finds the current DeepSeek Harness profile and adds this plugin to it.
#
# The script is idempotent: rerunning refreshes cloudflared and re-adds the plugin.
# It is the source of truth for the bootstrap; README only exposes the one command.
#
# Dry run (prints planned steps, changes nothing):
#   $env:DSH_DRY_RUN = '1'; irm https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.ps1 | iex
#   powershell -ExecutionPolicy Bypass -File .\bootstrap.ps1 -DryRun
#
# Environment overrides:
#   DSH_CLI      path to the dsh executable (default: dsh on PATH; install the
#                DSH command or set DSH_CLI if dsh is not on PATH)
#   DSH_PROFILE  target profile name (default: desktop if present, else web)
#   DSH_HOME     DSH data directory (default: %USERPROFILE%\.dsh)

param(
  [switch]$DryRun
)

# Run in a child scope so preference changes do not leak into the caller's shell.
& {
  param(
    [switch]$DryRun
  )

  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'

  $CloudflaredVersion = '2026.12.2'
  $PluginSpec = 'github:Kinsman4249/dsh-llm-pi-ai-headers'

  function Write-Step([string]$Message) {
    Write-Host $Message
  }

  function Fail([string]$Message) {
    throw "Error: $Message"
  }

  $isWindows = ($env:OS -eq 'Windows_NT')
  if (-not $isWindows) {
    try {
      $isWindows = [System.Environment]::OSVersion.Platform -eq [System.PlatformID]::Win32NT
    } catch {
      $isWindows = $false
    }
  }
  if (-not $isWindows) {
    Fail 'bootstrap.ps1 supports Windows only. On macOS or Linux use bootstrap.sh.'
  }

  # Prefer the OS architecture; fall back to PROCESSOR_ARCHITECTURE on old .NET.
  $arch = $null
  try {
    $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
  } catch {
    $arch = $null
  }
  if ([string]::IsNullOrWhiteSpace($arch)) {
    $arch = $env:PROCESSOR_ARCHITECTURE
  }
  if ([string]::IsNullOrWhiteSpace($arch)) {
    $arch = ''
  }

  # Pinned cloudflared 2026.12.2 portable Windows binaries (raw .exe, not .msi).
  $asset = $null
  $sha256 = $null
  switch -Regex ($arch) {
    '^(x64|amd64|x86_64)$' {
      $asset = 'cloudflared-windows-amd64.exe'
      $sha256 = '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'
      break
    }
    '^(x86|i386|i686)$' {
      $asset = 'cloudflared-windows-386.exe'
      $sha256 = '017709a6d7e6bebb1e6691a0e856002a78ba1431531a31495ce85a04c69305b1'
      break
    }
    default {
      Fail "Unsupported Windows architecture: $arch. Supported: x64 (amd64) and x86 (386)."
    }
  }

  $url = "https://github.com/cloudflare/cloudflared/releases/download/$CloudflaredVersion/$asset"

  $userProfile = $env:USERPROFILE
  if ([string]::IsNullOrWhiteSpace($userProfile)) {
    Fail 'USERPROFILE is not set.'
  }
  $installDir = Join-Path $userProfile '.local\bin'
  $target = Join-Path $installDir 'cloudflared.exe'

  # DSH_HOME defaults to %USERPROFILE%\.dsh. An explicit DSH_PROFILE always wins.
  $dshHome = $env:DSH_HOME
  if ([string]::IsNullOrWhiteSpace($dshHome)) {
    $dshHome = Join-Path $userProfile '.dsh'
  }
  $profileName = $env:DSH_PROFILE
  if ([string]::IsNullOrWhiteSpace($profileName)) {
    $desktopDir = Join-Path (Join-Path $dshHome 'profiles') 'desktop'
    $webDir = Join-Path (Join-Path $dshHome 'profiles') 'web'
    if (Test-Path -LiteralPath $desktopDir -PathType Container) {
      $profileName = 'desktop'
    } elseif (Test-Path -LiteralPath $webDir -PathType Container) {
      $profileName = 'web'
    } else {
      Fail "No DSH profile found under '$dshHome\profiles' (looked for desktop and web). Set DSH_PROFILE or DSH_HOME, or install DeepSeek Harness first."
    }
  }

  # DSH_CLI may be an executable path or a command name. Otherwise use dsh on
  # PATH. On Windows the DSH command installer adds its CLI directory to PATH,
  # so there is no extra fallback path here; set DSH_CLI if dsh is not on PATH.
  $dshCli = $null
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_CLI)) {
    $dshCli = $env:DSH_CLI
    $cmd = Get-Command $dshCli -ErrorAction SilentlyContinue
    if ($null -eq $cmd) {
      Fail "DSH_CLI '$dshCli' was not found or is not executable. Set DSH_CLI to the dsh executable path."
    }
  } else {
    $cmd = Get-Command dsh -ErrorAction SilentlyContinue
    if ($null -eq $cmd) {
      Fail "DeepSeek Harness CLI 'dsh' was not found on PATH. Install DSH and its command (so dsh is on PATH), or set DSH_CLI to the dsh executable path."
    }
    $dshCli = $cmd.Source
    if ([string]::IsNullOrWhiteSpace($dshCli)) {
      $dshCli = $cmd.Path
    }
    if ([string]::IsNullOrWhiteSpace($dshCli)) {
      $dshCli = $cmd.Name
    }
  }

  $dry = $DryRun.IsPresent -or ($env:DSH_DRY_RUN -eq '1')

  Write-Step "Cloudflared $CloudflaredVersion (windows/$arch): $asset"
  Write-Step "Download URL: $url"
  Write-Step "Expected SHA-256: $sha256"
  Write-Step "Install target: $target"
  Write-Step "DSH CLI: $dshCli"
  Write-Step "DSH profile: $profileName"

  if ($dry) {
    Write-Step '[dry-run] Invoke-WebRequest the asset to a temporary directory.'
    Write-Step "[dry-run] Verify SHA-256 with Get-FileHash against $sha256."
    Write-Step "[dry-run] Install the binary at $target."
    Write-Step "[dry-run] Run: $dshCli plugin --profile $profileName add $PluginSpec"
    Write-Step '[dry-run] No files or profiles were changed.'
    return
  }

  # Include TLS 1.2 for older Windows PowerShell; newer versions manage TLS themselves.
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch {
    # Ignore if the runtime does not expose the legacy TLS switch.
  }

  $tempRoot = [System.IO.Path]::GetTempPath()
  $tempDir = Join-Path $tempRoot ('dsh-cloudflared-' + [Guid]::NewGuid().ToString('N'))
  $tempFile = Join-Path $tempDir $asset
  $staging = $null

  try {
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    Write-Step "Downloading $asset..."
    Invoke-WebRequest -Uri $url -OutFile $tempFile -UseBasicParsing
    if (-not (Test-Path -LiteralPath $tempFile -PathType Leaf)) {
      Fail "Download did not create $tempFile."
    }

    Write-Step 'Verifying SHA-256...'
    $actual = (Get-FileHash -LiteralPath $tempFile -Algorithm SHA256).Hash.ToLowerInvariant()
    $expected = $sha256.ToLowerInvariant()
    if ($actual -ne $expected) {
      Fail "SHA-256 mismatch for $asset: expected $expected, got $actual. Aborting; nothing was installed."
    }

    Write-Step "Installing portable cloudflared to $target..."
    if (-not (Test-Path -LiteralPath $installDir -PathType Container)) {
      New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    }
    $staging = Join-Path $installDir ('cloudflared.exe.tmp.' + $PID)
    Copy-Item -LiteralPath $tempFile -Destination $staging -Force
    Move-Item -LiteralPath $staging -Destination $target -Force
    $staging = $null

    Write-Step "Installing plugin into DSH profile '$profileName'..."
    & $dshCli plugin --profile $profileName add $PluginSpec
    $exitCode = $LASTEXITCODE
    if ($null -ne $exitCode -and $exitCode -ne 0) {
      Fail "DSH plugin install failed with exit code $exitCode."
    }
  } finally {
    if ($null -ne $staging -and (Test-Path -LiteralPath $staging)) {
      Remove-Item -LiteralPath $staging -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $tempDir) {
      # Delete only the temporary directory this script created under the system temp path.
      $resolvedTemp = [System.IO.Path]::GetFullPath($tempDir)
      $resolvedRoot = [System.IO.Path]::GetFullPath($tempRoot)
      if ($resolvedTemp.StartsWith($resolvedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $resolvedTemp -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }

  Write-Step ''
  Write-Step 'Done.'
  Write-Step 'Next steps:'
  Write-Step '  1. Restart DeepSeek Harness.'
  Write-Step '  2. Hard-refresh the browser (Ctrl+F5 or Ctrl+Shift+R).'
  Write-Step '  3. The Cloudflare Access sign-in opens automatically on the first challenged request.'
  Write-Step ('     To sign in manually: "' + $target + '" access login https://<hostname>')
  Write-Step "No admin rights were needed; cloudflared is installed at $target."
} -DryRun:$DryRun

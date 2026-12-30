# uninstall.ps1 - per-user cleanup for the Windows self-extracting installer.
#
# Removes the install directory from the user PATH and removes the plugin from
# the DSH profile when the dsh command and profile are available. The NSIS
# uninstaller deletes the AppData files and registry keys afterward.

param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\dsh-cf-ztna-helper'),
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Step([string]$Message) {
  Write-Host "[dsh-cf-ztna-helper] $Message"
}

function Remove-UserPath([string]$Dir) {
  $normalized = $Dir.Trim().Trim('"').TrimEnd('\')
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ([string]::IsNullOrWhiteSpace($current)) { return $false }
  $parts = @($current -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  $kept = @($parts | Where-Object { $_.Trim().Trim('"').TrimEnd('\') -ne $normalized })
  if ($kept.Count -eq $parts.Count) { return $false }
  $newPath = $kept -join ';'
  if ($DryRun) {
    Write-Step "[dry-run] remove $normalized from user PATH"
  } else {
    [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
  }
  return $true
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

function Remove-ProfilePlugin {
  $dshCli = Find-DshCli
  if ($null -eq $dshCli) {
    Write-Step 'DSH CLI not found; skipping profile plugin removal. Remove it later with: dsh plugin --profile <profile> remove @Kinsman4249/dsh-cf-ztna-helper'
    return $true
  }
  $profileName = Get-DshProfileName
  if ([string]::IsNullOrWhiteSpace($profileName)) {
    Write-Step 'DSH profile not found; skipping profile plugin removal.'
    return $true
  }
  $dshHome = Get-DshHome
  if ([string]::IsNullOrWhiteSpace($dshHome)) {
    Write-Step 'DSH home not found; skipping profile plugin removal.'
    return $true
  }
  $installedIndex = Join-Path $dshHome "profiles\$profileName\node_modules\@Kinsman4249\dsh-cf-ztna-helper\lib\index.js"
  if (-not (Test-Path -LiteralPath $installedIndex -PathType Leaf)) {
    Write-Step "Plugin is not installed in profile '$profileName'; nothing to remove."
    return $true
  }
  if ($DryRun) {
    Write-Step "[dry-run] $dshCli plugin --profile $profileName remove @Kinsman4249/dsh-cf-ztna-helper"
    return $true
  }
  Write-Step "Removing plugin from DSH profile '$profileName'..."
  & $dshCli plugin --profile $profileName remove '@Kinsman4249/dsh-cf-ztna-helper'
  $exitCode = $LASTEXITCODE
  if ($null -ne $exitCode -and $exitCode -ne 0) {
    Write-Step "DSH plugin removal failed with exit code $exitCode. Remove it manually with: dsh plugin --profile $profileName remove @Kinsman4249/dsh-cf-ztna-helper"
    return $false
  }
  Write-Step "Removed plugin from profile '$profileName'."
  return $true
}

Write-Step 'dsh-cf-ztna-helper Windows uninstaller'
Write-Step "Install directory: $InstallDir"
if (Remove-UserPath $InstallDir) {
  Write-Step 'Removed the install directory from the user PATH.'
} else {
  Write-Step 'The install directory was not on the user PATH.'
}
$profileOk = Remove-ProfilePlugin
if (-not $profileOk) { exit 1 }

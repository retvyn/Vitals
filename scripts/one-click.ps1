# Vitals one-click script for Windows (server + agent). Run as Administrator.
#
#   .\one-click.ps1                                     interactive menu
#   .\one-click.ps1 install-server   [-Listen 25012] [-DataDir DIR] [-Version V]
#   .\one-click.ps1 install-agent    -ServerUrl URL -AgentToken TOKEN [-NodeId ID] [-NetIface IFACE] [-DisableUpdate] [-Version V]
#   .\one-click.ps1 reconnect-agent  -NodeId ID -AgentToken TOKEN [-ServerUrl URL] [-NetIface IFACE] [-DisableUpdate] [-Version V]
#   .\one-click.ps1 upgrade-server   [-Version V]
#   .\one-click.ps1 upgrade-agent    [-Version V]
#   .\one-click.ps1 uninstall-server [-KeepData]
#   .\one-click.ps1 uninstall-agent
#
# Keep this file ASCII-only so Windows PowerShell 5.1 parses the raw download correctly.
param(
  [string]$Command = "",
  [string]$ServerUrl = "",
  [string]$AgentToken = "",
  [string]$NodeId = "",
  [string]$NetIface = "",
  [switch]$DisableUpdate,
  [string]$Listen = "",
  [string]$DataDir = "",
  [switch]$KeepData,
  [string]$Version = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Repo = "retvyn/Vitals"
$ServerInstallDir = Join-Path $env:ProgramData "Vitals"
$AgentInstallDir = Join-Path $env:ProgramData "VitalsAgent"
$LegacyAgentDir = $ServerInstallDir
$ServerService = "VitalsServer"
$AgentService = "VitalsAgent"
$NodeIdFile = Join-Path $AgentInstallDir "node-id"
$TokenFile = Join-Path $AgentInstallDir "agent-token"
$LegacyAgentBin = Join-Path $LegacyAgentDir "vitals-agent.exe"
$LegacyNodeIdFile = Join-Path $LegacyAgentDir ".vitals-node-id"
$LegacyTokenFile = Join-Path $LegacyAgentDir ".vitals-agent-token"

function Get-InstallDir([string]$Type) {
  if ($Type -eq "agent") { return $AgentInstallDir }
  return $ServerInstallDir
}

function Get-BinaryPath([string]$Type) {
  return Join-Path (Get-InstallDir $Type) ("vitals-{0}.exe" -f $Type)
}

function Normalize-WinPath([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) { return "" }
  $trimmed = $Path.Trim()
  # Treat bare drive specifiers like "C:" as drive roots so GetFullPath never resolves them to CWD.
  if ($trimmed -match '^[A-Za-z]:$') { $trimmed = $trimmed + '\' }
  try {
    $full = [IO.Path]::GetFullPath($trimmed)
  } catch {
    return ""
  }
  if ($full -match '^[A-Za-z]:\\$') { return $full }
  return $full.TrimEnd('\', '/')
}

function Test-SameWinPath([string]$A, [string]$B) {
  $na = Normalize-WinPath $A
  $nb = Normalize-WinPath $B
  if (-not $na -or -not $nb) { return $false }
  return [string]::Equals($na, $nb, [StringComparison]::OrdinalIgnoreCase)
}

function Test-WinPathSameOrDescendant([string]$Path, [string]$Base) {
  $np = Normalize-WinPath $Path
  $nb = Normalize-WinPath $Base
  if (-not $np -or -not $nb) { return $false }
  if ([string]::Equals($np, $nb, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  $prefix = $nb.TrimEnd('\') + "\"
  return $np.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
}

function Test-ProtectedSystemDir([string]$Path) {
  $np = Normalize-WinPath $Path
  if (-not $np) { return $true }
  if ($np -match '^[A-Za-z]:\\?$') { return $true }
  if ($np -match '^\\\\[^\\]+\\[^\\]+\\?$') { return $true }
  $systemDriveRoot = ""
  if (-not [string]::IsNullOrWhiteSpace($env:SystemDrive)) {
    $systemDriveRoot = $env:SystemDrive.TrimEnd('\', '/') + "\"
  }
  $protected = @(
    "C:\",
    "C:\ProgramData",
    "C:\Program Files",
    "C:\Program Files (x86)",
    "C:\Windows",
    "C:\Users",
    $systemDriveRoot,
    $env:SystemRoot,
    $env:ProgramData,
    $env:ProgramFiles,
    ${env:ProgramFiles(x86)},
    $env:USERPROFILE,
    $env:LOCALAPPDATA,
    $env:APPDATA,
    $env:TEMP,
    $env:TMP
  )
  foreach ($entry in $protected) {
    if (-not [string]::IsNullOrWhiteSpace($entry)) {
      if (Test-SameWinPath $np $entry) { return $true }
    }
  }
  return $false
}

function Test-DirHasServerIndicators([string]$Dir) {
  if ([string]::IsNullOrWhiteSpace($Dir) -or -not (Test-Path -LiteralPath $Dir)) { return $false }
  $serverBins = Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like "vitals-server*" }
  if ($serverBins) { return $true }
  foreach ($indicator in @("vitals.db", "state.json", "server.conf", "data")) {
    if (Test-Path -LiteralPath (Join-Path $Dir $indicator)) { return $true }
  }
  return $false
}

function Test-SafeAgentDirToRemove([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
  if ($Path -match '(?:^|[\\/])\.\.(?:$|[\\/])') { return $false }
  if (-not [IO.Path]::IsPathRooted($Path.Trim())) { return $false }
  $full = Normalize-WinPath $Path
  if (-not $full) { return $false }
  if (Test-Path -LiteralPath $full) {
    $item = Get-Item -LiteralPath $full -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      return $false
    }
  }
  if (Test-ProtectedSystemDir $full) { return $false }
  foreach ($shared in @("C:\ProgramData\Vitals", $ServerInstallDir, $LegacyAgentDir)) {
    if (-not [string]::IsNullOrWhiteSpace($shared)) {
      if ((Test-WinPathSameOrDescendant $full $shared) -or (Test-WinPathSameOrDescendant $shared $full)) {
        return $false
      }
    }
  }
  if (Test-DirHasServerIndicators $full) { return $false }
  return $true
}

function Test-KnownAgentStateLeaf([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
  $leaf = Split-Path -Leaf $Path
  return ($leaf -in @("node-id", ".vitals-node-id", "agent-token", ".vitals-agent-token"))
}

function Remove-ExactAgentFilesInDir([string]$Dir) {
  if ([string]::IsNullOrWhiteSpace($Dir) -or -not (Test-Path -LiteralPath $Dir)) { return }
  if (Test-ProtectedSystemDir $Dir) { return }
  $item = Get-Item -LiteralPath $Dir -Force -ErrorAction SilentlyContinue
  if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
  foreach ($name in @("vitals-agent.exe", "vitals-agent.exe.backup", "node-id", "agent-token", ".vitals-node-id", ".vitals-agent-token")) {
    $target = Join-Path $Dir $name
    if (Test-Path -LiteralPath $target) {
      $fi = Get-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue
      if ($fi -and -not $fi.PSIsContainer) {
        Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue
      }
    }
  }
  Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue |
    Where-Object { -not $_.PSIsContainer -and $_.Name -like "vitals-agent.exe.old.*" } |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
}

function Remove-LegacyAgentFiles([string]$Mode, [string[]]$ExtraPaths = @()) {
  $curBin = Get-BinaryPath "agent"
  $removedAny = $false
  if (-not [string]::IsNullOrWhiteSpace($LegacyAgentDir) -and (Test-Path -LiteralPath $LegacyAgentDir)) {
    $legacyDirItem = Get-Item -LiteralPath $LegacyAgentDir -Force -ErrorAction SilentlyContinue
    if ($legacyDirItem -and $legacyDirItem.PSIsContainer -and -not ($legacyDirItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      $legacyFiles = @(
        $LegacyAgentBin,
        ($LegacyAgentBin + ".backup"),
        $LegacyNodeIdFile,
        $LegacyTokenFile
      )
      foreach ($f in $legacyFiles) {
        if ($Mode -eq "migrate" -and (Test-SameWinPath $f $curBin)) {
          continue
        }
        if (Test-Path -LiteralPath $f) {
          $fi = Get-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue
          if ($fi -and -not $fi.PSIsContainer) {
            Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue
            $removedAny = $true
          }
        }
      }
      if ($removedAny -and -not (Test-ProtectedSystemDir $LegacyAgentDir) -and -not (Test-DirHasServerIndicators $LegacyAgentDir)) {
        Remove-DirIfEmpty $LegacyAgentDir
      }
    }
  }
  foreach ($extra in (@($NodeIdFile, $TokenFile) + $ExtraPaths)) {
    if ([string]::IsNullOrWhiteSpace($extra)) { continue }
    if ((Test-KnownAgentStateLeaf $extra) -and (Test-Path -LiteralPath $extra)) {
      $fi = Get-Item -LiteralPath $extra -Force -ErrorAction SilentlyContinue
      if ($fi -and -not $fi.PSIsContainer -and -not ($fi.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $extra -Force -ErrorAction SilentlyContinue
      }
    }
  }
}

function Resolve-GitHubVersion([int]$TimeoutSec = 15) {
  $v = ""
  # Prefer the web redirect URL first to avoid unauthenticated API rate limits.
  try {
    $req = [System.Net.HttpWebRequest]::Create("https://github.com/$Repo/releases/latest")
    $req.Method = "GET"
    $req.AllowAutoRedirect = $false
    $req.UserAgent = "Vitals-Installer"
    $req.Timeout = $TimeoutSec * 1000
    $resp = $req.GetResponse()
    try {
      $loc = $resp.Headers["Location"]
      if ($loc -and ($loc.Trim() -match '/releases/tag/([^/?#\s]+)/?(?:[?#].*)?$')) {
        $v = $Matches[1]
      }
    } finally {
      $resp.Close()
    }
  } catch {}
  if (-not $v -or $v -eq "latest") {
    try {
      $rel = Invoke-RestMethod -UseBasicParsing -TimeoutSec $TimeoutSec -UserAgent "Vitals-Installer" -Headers @{ "Accept" = "application/vnd.github+json" } "https://api.github.com/repos/$Repo/releases/latest"
      if ($rel -and $rel.tag_name) {
        $tag = "$($rel.tag_name)".Trim()
        if ($tag -and $tag -ne "latest" -and -not $tag.Contains("/") -and $tag -notmatch '\s') {
          $v = $tag
        }
      }
    } catch {}
  }
  return $v
}

function Resolve-Version([string]$Value) {
  $v = "$Value".Trim()
  if (-not $v -or $v -eq "latest") {
    $v = Resolve-GitHubVersion 15
    if (-not $v -or $v -eq "latest") { throw "Unable to resolve the latest release from GitHub; pass -Version." }
  }
  if (-not $v.StartsWith("v")) { $v = "v" + $v }
  return $v
}

function Protect-Dir([string]$Dir) {
  if (-not [string]::IsNullOrWhiteSpace($Dir) -and (Test-Path -LiteralPath $Dir) -and -not (Test-ProtectedSystemDir $Dir)) {
    & icacls $Dir /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null
  }
}

# Download, verify and place the binary. The service must already be stopped.
function Install-Binary([string]$Type, [string]$Ver) {
  $arch = "amd64"
  $cpu = $env:PROCESSOR_ARCHITEW6432
  if (-not $cpu) { $cpu = $env:PROCESSOR_ARCHITECTURE }
  # Releases ship an arm64 build for the agent only; the server runs under x64 emulation.
  if ($cpu -eq "ARM64" -and $Type -eq "agent") { $arch = "arm64" }
  $asset = "vitals-$Type-windows-$arch.exe"
  $base = "https://github.com/$Repo/releases/download/$Ver"
  $installDir = Get-InstallDir $Type
  New-Item -ItemType Directory -Path $installDir -Force | Out-Null
  Protect-Dir $installDir
  $tmp = Join-Path $installDir (".download-" + [guid]::NewGuid().ToString("N"))
  try {
    Write-Host "Downloading $asset $Ver ($base) ..."
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 120 "$base/$asset" -OutFile $tmp
    $sums = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 "$base/SHA256SUMS").Content
    if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
    $expected = ""
    foreach ($line in ($sums -split "`n")) {
      $trimmedLine = $line.Trim()
      if ($trimmedLine -match '^([A-Fa-f0-9]{64})\s+\*?(?:\./)?(\S+)$') {
        if ($Matches[2] -eq $asset) {
          $expected = $Matches[1].ToLowerInvariant()
          break
        }
      }
    }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $tmp).Hash.ToLowerInvariant()
    if (-not $expected -or $actual -ne $expected) { throw "Checksum mismatch: $asset" }
    $destBin = Get-BinaryPath $Type
    $moved = $false
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
      try {
        Move-Item -LiteralPath $tmp -Destination $destBin -Force
        $moved = $true
        break
      } catch {
        if ($attempt -eq 4) { throw }
        Start-Sleep -Milliseconds 500
      }
    }
    if (-not $moved) { throw "Failed to install binary to $destBin" }
  } finally {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
  }
}

function Quote([string]$Value) {
  $escaped = [regex]::Replace($Value, '(\\*)"', '$1$1\"')
  $escaped = [regex]::Replace($escaped, '(\\+)$', '$1$1')
  return '"' + $escaped + '"'
}

function Get-ServiceArgValue([string]$CommandLine, [string]$Flag) {
  if ([string]::IsNullOrWhiteSpace($CommandLine)) { return "" }
  $bare = $Flag.TrimStart('-')
  $escaped = [regex]::Escape($bare)
  if ($CommandLine -match "(?:^|\s)--?$escaped\s+`"((?:[^`"\\]|\\.)*)`"") {
    $val = [regex]::Replace($Matches[1], '(\\*)(?:\\")', { param($m) ("\" * [int][Math]::Floor($m.Groups[1].Value.Length / 2)) + '"' })
    $val = [regex]::Replace($val, '(\\+)$', { param($m) "\" * [int][Math]::Floor($m.Groups[1].Value.Length / 2) })
    return $val.Trim()
  }
  if ($CommandLine -match "(?:^|\s)--?$escaped\s+([^\s`"]+)") {
    return $Matches[1].Trim()
  }
  return ""
}

function Stop-IfRunning([string]$Name) {
  if (Get-Service -Name $Name -ErrorAction SilentlyContinue) {
    $cim = Get-CimInstance -ClassName Win32_Service -Filter "Name='$Name'" -ErrorAction SilentlyContinue
    $svcPid = if ($cim -and $cim.ProcessId) { [int]$cim.ProcessId } else { 0 }
    Stop-Service -Name $Name -Force -ErrorAction SilentlyContinue
    (Get-Service -Name $Name).WaitForStatus("Stopped", [TimeSpan]::FromSeconds(30))
    if ($svcPid -gt 0) {
      for ($i = 0; $i -lt 20; $i++) {
        if (-not (Get-Process -Id $svcPid -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 500
      }
    }
  }
}

function Get-ServiceEnvValue([string]$Name, [string]$Key) {
  $regPath = "HKLM:\SYSTEM\CurrentControlSet\Services\$Name"
  $props = Get-ItemProperty -LiteralPath $regPath -Name "Environment" -ErrorAction SilentlyContinue
  if (-not $props -or -not $props.Environment) { return "" }
  $prefix = $Key + "="
  foreach ($entry in @($props.Environment)) {
    if ($entry -is [string] -and $entry.StartsWith($prefix, [StringComparison]::Ordinal)) {
      return $entry.Substring($prefix.Length).Trim()
    }
  }
  return ""
}

function Set-ServiceEnvironment([string]$Name, [string[]]$Entries = @(), [string[]]$RemoveKeys = @()) {
  $regPath = "HKLM:\SYSTEM\CurrentControlSet\Services\$Name"
  if ((-not $Entries -or $Entries.Count -eq 0) -and (-not $RemoveKeys -or $RemoveKeys.Count -eq 0)) { return }
  $managedKeys = @{}
  foreach ($entry in @($Entries)) {
    if ($entry -is [string] -and $entry.Contains("=")) {
      $key = $entry.Substring(0, $entry.IndexOf("="))
      if ($key) { $managedKeys[$key] = $true }
    }
  }
  foreach ($rmKey in @($RemoveKeys)) {
    if (-not [string]::IsNullOrWhiteSpace($rmKey)) { $managedKeys[$rmKey] = $true }
  }
  $merged = @($Entries)
  $props = Get-ItemProperty -LiteralPath $regPath -Name "Environment" -ErrorAction SilentlyContinue
  if ($props -and $props.Environment) {
    foreach ($existingEntry in @($props.Environment)) {
      if ($existingEntry -is [string] -and $existingEntry.Contains("=")) {
        $existingKey = $existingEntry.Substring(0, $existingEntry.IndexOf("="))
        if ($existingKey -and -not $managedKeys.ContainsKey($existingKey)) {
          $merged += $existingEntry
        }
      }
    }
  }
  if ($merged.Count -gt 0) {
    Set-ItemProperty -LiteralPath $regPath -Name "Environment" -Type MultiString -Value $merged
  } elseif ($props -and $null -ne $props.Environment) {
    Remove-ItemProperty -LiteralPath $regPath -Name "Environment" -ErrorAction SilentlyContinue
  }
}

# Create the service, or update its command line and optional environment, then start it.
function Set-ServiceCommand([string]$Name, [string]$Display, [string]$CommandLine, [string[]]$EnvEntries = @(), [string[]]$RemoveEnvKeys = @()) {
  if (Get-Service -Name $Name -ErrorAction SilentlyContinue) {
    Stop-IfRunning $Name
    $svc = Get-CimInstance -ClassName Win32_Service -Filter "Name='$Name'"
    $result = Invoke-CimMethod -InputObject $svc -MethodName Change -Arguments @{ PathName = $CommandLine }
    if ($result.ReturnValue -ne 0) { throw "Failed to update service $Name (code $($result.ReturnValue))" }
  } else {
    New-Service -Name $Name -DisplayName $Display -BinaryPathName $CommandLine -StartupType Automatic | Out-Null
  }
  if (($EnvEntries -and $EnvEntries.Count -gt 0) -or ($RemoveEnvKeys -and $RemoveEnvKeys.Count -gt 0)) {
    Set-ServiceEnvironment $Name $EnvEntries $RemoveEnvKeys
  }
  & sc.exe failure $Name reset= 86400 actions= restart/5000/restart/5000/restart/5000 | Out-Null
  & sc.exe failureflag $Name 1 | Out-Null
  Start-Service -Name $Name
}

function Get-ServiceCommand([string]$Name) {
  $svc = Get-CimInstance -ClassName Win32_Service -Filter "Name='$Name'"
  if ($svc) { return [string]$svc.PathName }
  return ""
}

function Remove-ServiceIfExists([string]$Name) {
  if (Get-Service -Name $Name -ErrorAction SilentlyContinue) {
    Stop-IfRunning $Name
    & sc.exe delete $Name | Out-Null
    for ($i = 0; $i -lt 20; $i++) {
      if (-not (Get-Service -Name $Name -ErrorAction SilentlyContinue)) { break }
      Start-Sleep -Milliseconds 500
    }
  }
}

function Read-SecretFile([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path)) { return "" }
  $raw = Get-Content -LiteralPath $Path -Raw -ErrorAction SilentlyContinue
  if ($null -eq $raw) { return "" }
  return $raw.TrimStart([char]0xFEFF).Trim()
}

function Read-FirstExistingSecret([string[]]$Candidates) {
  foreach ($candidate in $Candidates) {
    $val = Read-SecretFile $candidate
    if ($val) { return $val }
  }
  return ""
}

function Cleanup-TempArtifactsInDir([string]$Dir) {
  if (-not [string]::IsNullOrWhiteSpace($Dir) -and (Test-Path -LiteralPath $Dir)) {
    Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like ".download-*" -or $_.Name -like ".vitals-update-*" -or $_.Name -like ".tmp-*" -or $_.Name -like "*.exe.old.*" } |
      ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

function Remove-DirIfEmpty([string]$Dir) {
  if (-not [string]::IsNullOrWhiteSpace($Dir) -and (Test-Path -LiteralPath $Dir)) {
    if (-not (Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue)) {
      Remove-Item -LiteralPath $Dir -Force -ErrorAction SilentlyContinue
    }
  }
}

# ---------- Server ----------

function Install-Server([string]$ListenAddr, [string]$Dir, [string]$Ver) {
  # Reinstall keeps the existing listen address and data directory.
  $existing = Get-ServiceCommand $ServerService
  if (-not $ListenAddr) { $ListenAddr = Get-ServiceArgValue $existing "-listen" }
  if (-not $Dir) { $Dir = Get-ServiceArgValue $existing "-data-dir" }
  if (-not $ListenAddr) { $ListenAddr = "25012" }
  if (-not $Dir) { $Dir = Join-Path $ServerInstallDir "data" }
  $Ver = Resolve-Version $Ver
  New-Item -ItemType Directory -Path $Dir -Force | Out-Null
  Stop-IfRunning $ServerService
  Install-Binary "server" $Ver

  $adminPath = ""
  $adminUser = ""
  $password = ""
  $initLines = & (Get-BinaryPath "server") -init -data-dir $Dir
  if ($LASTEXITCODE -ne 0) { throw "Failed to initialize server data directory." }
  foreach ($line in $initLines) {
    if ($line -match '^admin_path=(.*)$') { $adminPath = $Matches[1] }
    elseif ($line -match '^admin_user=(.*)$') { $adminUser = $Matches[1] }
    elseif ($line -match '^admin_pass=(.*)$') { $password = $Matches[1] }
  }

  $cmd = "{0} -listen {1} -data-dir {2}" -f (Quote (Get-BinaryPath "server")), (Quote $ListenAddr), (Quote $Dir)
  Set-ServiceCommand $ServerService "Vitals Server" $cmd @() @("VITALS_ADMIN_PASS", "VITALS_ADMIN_USER", "VITALS_ADMIN_PATH", "VITALS_JWT_SECRET", "VITALS_AGENT_TOKEN", "VITALS_MIRROR")

  $port = $ListenAddr.Split(":")[-1]
  Write-Host ""
  Write-Host "Vitals Server $Ver installed and started"
  Write-Host "  Status page: http://<server-ip>:$port/"
  if ($adminPath) { Write-Host ("  Admin:       http://<server-ip>:{0}/{1}" -f $port, $adminPath.TrimStart("/")) }
  if ($adminUser) { Write-Host ("  Username:    {0}" -f $adminUser) }
  if ($password) { Write-Host "  Password:    $password (cleared after first sign-in or password change)" }
  Write-Host "  Data dir:    $Dir"
}

function Uninstall-Server([bool]$Keep) {
  $defaultDataDir = Join-Path $ServerInstallDir "data"
  $dataDir = $defaultDataDir
  $existing = Get-ServiceCommand $ServerService
  $configuredDataDir = Get-ServiceArgValue $existing "-data-dir"
  if ($configuredDataDir) { $dataDir = $configuredDataDir }
  Remove-ServiceIfExists $ServerService
  # Only clean shared temp artifacts in ServerInstallDir when no legacy co-located agent binary exists there.
  if (-not (Test-Path -LiteralPath $LegacyAgentBin)) {
    Cleanup-TempArtifactsInDir $ServerInstallDir
  }
  Remove-Item -LiteralPath (Get-BinaryPath "server") -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath ((Get-BinaryPath "server") + ".backup") -Force -ErrorAction SilentlyContinue
  Get-ChildItem -LiteralPath $ServerInstallDir -Force -ErrorAction SilentlyContinue |
    Where-Object { -not $_.PSIsContainer -and $_.Name -like "vitals-server.exe.old.*" } |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
  if ($Keep) {
    Write-Host "Data directory kept: $dataDir"
  } elseif (Test-SameWinPath $dataDir $defaultDataDir) {
    $normDataDir = Normalize-WinPath $dataDir
    $isReparse = $false
    if ($normDataDir -and (Test-Path -LiteralPath $normDataDir)) {
      $dataItem = Get-Item -LiteralPath $normDataDir -Force -ErrorAction SilentlyContinue
      if ($dataItem -and ($dataItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        $isReparse = $true
      }
    }
    if (-not $normDataDir -or $isReparse -or (Test-ProtectedSystemDir $normDataDir)) {
      Write-Warning "Refusing recursive removal of protected or symlinked data directory: $dataDir"
    } else {
      Remove-Item -LiteralPath $normDataDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  } else {
    Write-Host "Custom data directory not removed: $dataDir"
  }
  Remove-DirIfEmpty $ServerInstallDir
  Write-Host "Vitals Server uninstalled"
}

# ---------- Agent ----------

function Test-SmartctlInstalled {
  return [bool]((Get-Command smartctl -ErrorAction SilentlyContinue) -or
      (Test-Path "C:\Program Files\smartmontools\bin\smartctl.exe") -or
      (Test-Path "C:\Program Files (x86)\smartmontools\bin\smartctl.exe"))
}

function Invoke-SmartmontoolsPkgManager([string]$Exe, [string[]]$Args, [string]$Label) {
  if (-not (Get-Command $Exe -ErrorAction SilentlyContinue)) { return $false }
  $prevEAP = $ErrorActionPreference
  try {
    $ErrorActionPreference = "Continue"
    & $Exe @Args 2>&1 | Out-Null
  } catch {} finally {
    $ErrorActionPreference = $prevEAP
  }
  if (Test-SmartctlInstalled) {
    Write-Host "  smartmontools installed via $Label."
    return $true
  }
  return $false
}

# Best-effort smartmontools installation for SMART disk metrics; never aborts install/upgrade.
function Ensure-Smartmontools {
  if (Test-SmartctlInstalled) {
    return
  }
  Write-Host "Checking optional smartmontools for SMART disk telemetry ..."
  try {
    if (Invoke-SmartmontoolsPkgManager "winget" @("install", "--id", "smartmontools.smartmontools", "--silent", "--accept-package-agreements", "--accept-source-agreements") "winget") { return }
    if (Invoke-SmartmontoolsPkgManager "choco" @("install", "smartmontools", "-y", "--no-progress") "Chocolatey") { return }
    # Fallback: download official Windows silent NSIS installer directly from GitHub Releases.
    $rel = Invoke-RestMethod -UseBasicParsing -TimeoutSec 15 "https://api.github.com/repos/smartmontools/smartmontools/releases/latest"
    $asset = @($rel.assets) | Where-Object { $_.name -like "*.win32-setup.exe" } | Select-Object -First 1
    if ($asset -and $asset.browser_download_url) {
      New-Item -ItemType Directory -Path $AgentInstallDir -Force | Out-Null
      Protect-Dir $AgentInstallDir
      $tmpExe = Join-Path $AgentInstallDir (".smartmontools-setup-" + [guid]::NewGuid().ToString("N") + ".exe")
      try {
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 -Uri $asset.browser_download_url -OutFile $tmpExe
        $verified = $false
        $sig = Get-AuthenticodeSignature -LiteralPath $tmpExe -ErrorAction SilentlyContinue
        if ($sig -and $sig.Status -eq "Valid") {
          $verified = $true
        } else {
          $shaAsset = @($rel.assets) | Where-Object {
            $_.name -eq ($asset.name + ".sha256") -or $_.name -eq ($asset.name + ".sha256sum") -or $_.name -eq "SHA256SUMS"
          } | Select-Object -First 1
          if ($shaAsset -and $shaAsset.browser_download_url) {
            $shaRaw = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 -Uri $shaAsset.browser_download_url).Content
            if ($shaRaw -is [byte[]]) { $shaRaw = [Text.Encoding]::ASCII.GetString($shaRaw) }
            $expectedSha = ""
            foreach ($line in ($shaRaw -split "`n")) {
              if ($line -match '^([A-Fa-f0-9]{64})(?:\s+\*?(\S+))?') {
                if (-not $Matches[2] -or $Matches[2] -eq $asset.name) {
                  $expectedSha = $Matches[1].ToLowerInvariant()
                  break
                }
              }
            }
            $actualSha = (Get-FileHash -Algorithm SHA256 -LiteralPath $tmpExe).Hash.ToLowerInvariant()
            if ($expectedSha -and $actualSha -eq $expectedSha) {
              $verified = $true
            }
          }
        }
        if ($verified) {
          Start-Process -FilePath $tmpExe -ArgumentList "/S" -Wait -WindowStyle Hidden
        } else {
          Write-Host "  Note: smartmontools installer verification failed; skipping."
        }
      } finally {
        Remove-Item -LiteralPath $tmpExe -Force -ErrorAction SilentlyContinue
      }
      if (Test-SmartctlInstalled) {
        Write-Host "  smartmontools installed from official release."
        return
      }
    }
    Write-Host "  Note: smartmontools was skipped (optional); basic disk metrics remain enabled."
  } catch {
    Write-Host "  Note: smartmontools was skipped (optional); basic disk metrics remain enabled."
  }
}

function Normalize-NodeId([string]$Raw) {
  $id = "$Raw".Trim()
  if (-not $id) { throw "Invalid -NodeId: must not be empty." }
  if ($id -eq "." -or $id -eq "..") { throw "Invalid -NodeId: must not be '.' or '..'." }
  if ($id.Contains("/") -or $id.Contains("\")) { throw "Invalid -NodeId: must not contain '/' or '\'." }
  if ($id -match '[\x00-\x1F\x7F]') { throw "Invalid -NodeId: must not contain control characters." }
  if ([Text.Encoding]::UTF8.GetByteCount($id) -gt 128) { throw "Invalid -NodeId: must not exceed 128 UTF-8 bytes." }
  return $id
}

function Normalize-ServerUrl([string]$Raw) {
  $u = "$Raw".Trim().TrimEnd("/")
  if ($u -match '^(https?://)([^/?#]+)(.*)$') {
    $scheme = $Matches[1]
    $auth = $Matches[2]
    $suffix = $Matches[3]
    if (-not $auth.Contains("@") -and -not $auth.StartsWith("[") -and $auth.Contains(":")) {
      $ipObj = $null
      if ([Net.IPAddress]::TryParse($auth, [ref]$ipObj) -and $ipObj.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetworkV6) {
        return "{0}[{1}]{2}" -f $scheme, $auth, $suffix
      }
      $lastColon = $auth.LastIndexOf(":")
      if ($lastColon -gt 0) {
        $hostPart = $auth.Substring(0, $lastColon)
        $portPart = $auth.Substring($lastColon + 1)
        $portNum = 0
        if ($portPart -match '^[0-9]+$' -and [int]::TryParse($portPart, [ref]$portNum) -and $portNum -ge 1 -and $portNum -le 65535) {
          if ([Net.IPAddress]::TryParse($hostPart, [ref]$ipObj) -and $ipObj.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetworkV6) {
            return "{0}[{1}]:{2}{3}" -f $scheme, $hostPart, $portPart, $suffix
          }
        }
      }
    }
  }
  return $u
}

function Register-AgentNode([string]$Url, [string]$Token, [string]$Id) {
  # Exchange the shared agent token for a token dedicated to this node.
  $resp = Invoke-RestMethod -UseBasicParsing -Method Post -TimeoutSec 15 -Body "" `
    -Headers @{ "X-AGENT-TOKEN" = $Token } `
    ("{0}/api/v1/agent/register?node_id={1}" -f $Url, [Uri]::EscapeDataString($Id))
  if (-not $resp.agent_token) { throw "Registration failed: the server returned no node token." }
  return [string]$resp.agent_token
}

function Build-AgentServiceEnv([string]$Url, [string]$Id, [string]$NodeToken, [string]$Iface, [bool]$NoUpdate) {
  $envList = @(
    "VITALS_SERVER_URL=$Url",
    "VITALS_AGENT_TOKEN=$NodeToken"
  )
  if ($Id) { $envList += "VITALS_NODE_ID=$Id" }
  if ($Iface) { $envList += "VITALS_NET_IFACE=$Iface" }
  if ($NoUpdate) { $envList += "VITALS_DISABLE_UPDATE=1" }
  return $envList
}

function Get-AgentServiceState([string]$Name = $AgentService) {
  $existing = Get-ServiceCommand $Name
  $url = Get-ServiceEnvValue $Name "VITALS_SERVER_URL"
  if (-not $url) { $url = Get-ServiceArgValue $existing "--server-url" }
  $nodeId = Get-ServiceEnvValue $Name "VITALS_NODE_ID"
  if (-not $nodeId) { $nodeId = Get-ServiceArgValue $existing "--node-id" }
  $token = Get-ServiceEnvValue $Name "VITALS_AGENT_TOKEN"
  if (-not $token) { $token = Get-ServiceArgValue $existing "--agent-token" }
  $iface = Get-ServiceEnvValue $Name "VITALS_NET_IFACE"
  if (-not $iface) { $iface = Get-ServiceArgValue $existing "--net-iface" }
  $noUpdate = ((Get-ServiceEnvValue $Name "VITALS_DISABLE_UPDATE") -in @("1", "true", "TRUE")) -or ($existing -match '(?:^|\s)--?disable-update(?:\s|$)')
  $legacyFiles = @(
    (Get-ServiceArgValue $existing "--node-id-file"),
    (Get-ServiceArgValue $existing "--agent-token-file"),
    (Get-ServiceEnvValue $Name "VITALS_NODE_ID_FILE"),
    (Get-ServiceEnvValue $Name "VITALS_AGENT_TOKEN_FILE")
  )
  return @{
    Command         = $existing
    Url             = $url
    NodeId          = $nodeId
    Token           = $token
    Iface           = $iface
    NoUpdate        = $noUpdate
    NodeIdFile      = $legacyFiles[0]
    TokenFile       = $legacyFiles[1]
    NodeIdEnvFile   = $legacyFiles[2]
    TokenEnvFile    = $legacyFiles[3]
    LegacyFiles     = $legacyFiles
  }
}

function Apply-AgentServiceConfig([string]$Name, [string]$Url, [string]$Id, [string]$NodeToken, [string]$Iface, [bool]$NoUpdate) {
  $cmd = Quote (Get-BinaryPath "agent")
  $envEntries = Build-AgentServiceEnv $Url $Id $NodeToken $Iface $NoUpdate
  Set-ServiceCommand $Name "Vitals Agent" $cmd $envEntries @("VITALS_NODE_ID_FILE", "VITALS_AGENT_TOKEN_FILE", "VITALS_NODE_ALIAS", "VITALS_NODE_GROUP", "VITALS_NODE_NAME", "VITALS_NET_TESTS", "VITALS_TEST_INTERVAL", "VITALS_HOST_ROOT", "VITALS_MIRROR")
}

function Install-Agent([string]$Url, [string]$Token, [string]$Id, [string]$Iface, [bool]$NoUpdate, [string]$Ver) {
  $cur = Get-AgentServiceState $AgentService

  $Url = "$Url".Trim()
  if (-not $Url) { $Url = $cur.Url }
  $Url = Normalize-ServerUrl $Url
  if (-not $Url) { throw "-ServerUrl is required." }
  if (-not $Token) { throw "-AgentToken is required." }

  if ($Id) {
    $Id = Normalize-NodeId $Id
  } elseif ($cur.NodeId) {
    $Id = Normalize-NodeId $cur.NodeId
  } else {
    $foundId = Read-FirstExistingSecret @($NodeIdFile, $cur.NodeIdFile, $cur.NodeIdEnvFile, $LegacyNodeIdFile)
    if ($foundId) { $Id = Normalize-NodeId $foundId }
  }
  if (-not $Id) { $Id = "node-" + [guid]::NewGuid().ToString("N").Substring(0, 16) }
  $Ver = Resolve-Version $Ver

  $nodeToken = Register-AgentNode $Url $Token $Id

  Stop-IfRunning $AgentService
  Install-Binary "agent" $Ver
  Ensure-Smartmontools
  Protect-Dir $AgentInstallDir

  $Iface = "$Iface".Trim()
  $effectiveIface = if ($Iface) { $Iface } else { $cur.Iface }
  Apply-AgentServiceConfig $AgentService $Url $Id $nodeToken $effectiveIface ($NoUpdate -or $cur.NoUpdate)
  Remove-LegacyAgentFiles "migrate" $cur.LegacyFiles
  Write-Host ""
  Write-Host "Vitals Agent $Ver installed and started"
  Write-Host "  Node ID: $Id"
}

function Reconnect-Agent([string]$Url, [string]$Token, [string]$Id, [string]$Iface, [bool]$NoUpdate, [string]$Ver) {
  if (-not $Id) { throw "-NodeId is required." }
  $Id = Normalize-NodeId $Id
  if (-not $Token) { throw "-AgentToken is required." }
  $cur = Get-AgentServiceState $AgentService
  $Url = "$Url".Trim()
  if (-not $Url) { $Url = $cur.Url }
  $Url = Normalize-ServerUrl $Url
  if (-not $Url) { throw "-ServerUrl is required (no installed Agent configuration found)." }

  $newBin = Get-BinaryPath "agent"
  $hasNewBin = Test-Path -LiteralPath $newBin
  $hasLegacyBin = Test-Path -LiteralPath $LegacyAgentBin
  $hasSvc = [bool](Get-Service -Name $AgentService -ErrorAction SilentlyContinue)
  if (-not (($hasNewBin -or $hasLegacyBin) -and $hasSvc)) {
    Install-Agent $Url $Token $Id $Iface $NoUpdate $Ver
    return
  }

  $nodeToken = Register-AgentNode $Url $Token $Id

  Stop-IfRunning $AgentService
  New-Item -ItemType Directory -Path $AgentInstallDir -Force | Out-Null
  Protect-Dir $AgentInstallDir
  if (-not $hasNewBin -and $hasLegacyBin) {
    $tmpBin = Join-Path $AgentInstallDir (".migrate-" + [guid]::NewGuid().ToString("N") + ".exe")
    try {
      Copy-Item -LiteralPath $LegacyAgentBin -Destination $tmpBin -Force
      Move-Item -LiteralPath $tmpBin -Destination $newBin -Force
    } finally {
      Remove-Item -LiteralPath $tmpBin -Force -ErrorAction SilentlyContinue
    }
  }

  $Iface = "$Iface".Trim()
  $effectiveIface = if ($Iface) { $Iface } else { $cur.Iface }
  Apply-AgentServiceConfig $AgentService $Url $Id $nodeToken $effectiveIface ($NoUpdate -or $cur.NoUpdate)
  Remove-LegacyAgentFiles "migrate" $cur.LegacyFiles
  Write-Host ""
  Write-Host "Vitals Agent reconnected and restarted"
  Write-Host "  Node ID: $Id"
}

function Uninstall-Agent {
  $cur = Get-AgentServiceState $AgentService

  Remove-ServiceIfExists $AgentService
  if (Test-Path -LiteralPath $AgentInstallDir) {
    if (Test-SafeAgentDirToRemove $AgentInstallDir) {
      Remove-Item -LiteralPath $AgentInstallDir -Recurse -Force -ErrorAction SilentlyContinue
    } else {
      Write-Warning "Refusing recursive removal of protected or server-shared directory: $AgentInstallDir"
      Remove-ExactAgentFilesInDir $AgentInstallDir
    }
  }
  Remove-LegacyAgentFiles "uninstall" $cur.LegacyFiles
  Write-Host "Vitals Agent uninstalled"
}

# ---------- Upgrade ----------

function Upgrade-Component([string]$Type, [string]$Name, [string]$Ver) {
  if ($Type -eq "server") {
    if (-not (Test-Path -LiteralPath (Get-BinaryPath "server"))) { throw "Vitals server is not installed." }
    if (-not (Get-Service -Name $Name -ErrorAction SilentlyContinue)) { throw "Windows service $Name is not registered; run install-server instead." }
    $Ver = Resolve-Version $Ver
    Stop-IfRunning $Name
    Install-Binary "server" $Ver
    if (Get-ServiceEnvValue $Name "VITALS_MIRROR") {
      Set-ServiceEnvironment $Name @() @("VITALS_MIRROR")
    }
    Start-Service -Name $Name
    Write-Host "Vitals server upgraded to $Ver"
    return
  }

  $newBin = Get-BinaryPath "agent"
  $hasNewBin = Test-Path -LiteralPath $newBin
  $hasLegacyBin = Test-Path -LiteralPath $LegacyAgentBin
  if (-not ($hasNewBin -or $hasLegacyBin)) { throw "Vitals agent is not installed." }
  if (-not (Get-Service -Name $Name -ErrorAction SilentlyContinue)) { throw "Windows service $Name is not registered; run install-agent instead." }

  $cur = Get-AgentServiceState $Name
  $curNodeId = $cur.NodeId
  $curToken = $cur.Token

  $Ver = Resolve-Version $Ver
  Stop-IfRunning $Name
  Install-Binary "agent" $Ver
  Ensure-Smartmontools
  Protect-Dir $AgentInstallDir

  if (-not $curNodeId) {
    $migratedId = Read-FirstExistingSecret @($NodeIdFile, $cur.NodeIdFile, $cur.NodeIdEnvFile, $LegacyNodeIdFile)
    if ($migratedId) { $curNodeId = Normalize-NodeId $migratedId }
  }
  if (-not $curToken) {
    $curToken = Read-FirstExistingSecret @($TokenFile, $cur.TokenFile, $cur.TokenEnvFile, $LegacyTokenFile)
  }

  $pointsToNewBin = ($cur.Command -eq (Quote $newBin))
  $hasStaleMirror = [bool](Get-ServiceEnvValue $Name "VITALS_MIRROR")
  $hasLegacyFileRef = @($cur.LegacyFiles | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }).Count -gt 0
  $needRewrite = $hasLegacyBin -or (-not $pointsToNewBin) -or $hasLegacyFileRef -or (-not (Get-ServiceEnvValue $Name "VITALS_AGENT_TOKEN")) -or $hasStaleMirror

  $skipLegacyCleanup = $false
  if ($needRewrite) {
    if ($cur.Url -and $curToken) {
      Apply-AgentServiceConfig $Name $cur.Url $curNodeId $curToken $cur.Iface $cur.NoUpdate
    } else {
      $skipLegacyCleanup = $true
      Write-Warning "Skipping service migration and legacy Agent file cleanup because existing service credentials were incomplete; restarting existing service."
      Start-Service -Name $Name
    }
  } else {
    Start-Service -Name $Name
  }
  if (-not $skipLegacyCleanup) {
    Remove-LegacyAgentFiles "migrate" $cur.LegacyFiles
  }
  Write-Host "Vitals agent upgraded to $Ver"
}

# ---------- Entry ----------

function Show-Menu {
  Write-Host "Vitals one-click script"
  Write-Host "  1) Install server     2) Install agent"
  Write-Host "  3) Upgrade server     4) Upgrade agent"
  Write-Host "  5) Uninstall server   6) Uninstall agent"
  Write-Host "  7) Reconnect agent"
  Write-Host "  0) Exit"
  switch (Read-Host "Select") {
    "1" { Install-Server (Read-Host "Listen port [25012]") (Read-Host "Data directory [$ServerInstallDir\data]") "" }
    "2" {
      Install-Agent (Read-Host "Server URL (e.g. http://1.2.3.4:25012)") (Read-Host "Agent token") (Read-Host "Node ID (optional, enter existing ID to reconnect)") "" $false ""
    }
    "3" { Upgrade-Component "server" $ServerService "" }
    "4" { Upgrade-Component "agent" $AgentService "" }
    "5" { Uninstall-Server ((Read-Host "Keep data directory? [y/N]") -match '^[Yy]') }
    "6" { Uninstall-Agent }
    "7" {
      $defaultUrl = (Get-AgentServiceState $AgentService).Url
      $urlPrompt = if ($defaultUrl) { "Server URL [$defaultUrl]" } else { "Server URL (e.g. http://1.2.3.4:25012)" }
      $inputUrl = Read-Host $urlPrompt
      if (-not $inputUrl) { $inputUrl = $defaultUrl }
      Reconnect-Agent $inputUrl (Read-Host "Agent token") (Read-Host "Existing Node ID") "" $false ""
    }
    default { }
  }
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Run this script as Administrator."
}

switch ($Command) {
  "" { Show-Menu }
  "install-server" { Install-Server $Listen $DataDir $Version }
  "install-agent" { Install-Agent $ServerUrl $AgentToken $NodeId $NetIface $DisableUpdate.IsPresent $Version }
  "reconnect-agent" { Reconnect-Agent $ServerUrl $AgentToken $NodeId $NetIface $DisableUpdate.IsPresent $Version }
  "upgrade-server" { Upgrade-Component "server" $ServerService $Version }
  "upgrade-agent" { Upgrade-Component "agent" $AgentService $Version }
  "uninstall-server" { Uninstall-Server $KeepData.IsPresent }
  "uninstall-agent" { Uninstall-Agent }
  default {
    if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {
      Get-Content -LiteralPath $PSCommandPath -TotalCount 10 | Select-Object -Skip 2 | ForEach-Object { $_ -replace '^# ?', '' }
    } else {
      @(
        "  one-click.ps1                                     interactive menu"
        "  one-click.ps1 install-server   [-Listen 25012] [-DataDir DIR] [-Version V]"
        "  one-click.ps1 install-agent    -ServerUrl URL -AgentToken TOKEN [-NodeId ID] [-NetIface IFACE] [-DisableUpdate] [-Version V]"
        "  one-click.ps1 reconnect-agent  -NodeId ID -AgentToken TOKEN [-ServerUrl URL] [-NetIface IFACE] [-DisableUpdate] [-Version V]"
        "  one-click.ps1 upgrade-server   [-Version V]"
        "  one-click.ps1 upgrade-agent    [-Version V]"
        "  one-click.ps1 uninstall-server [-KeepData]"
        "  one-click.ps1 uninstall-agent"
      ) | ForEach-Object { Write-Host $_ }
    }
  }
}

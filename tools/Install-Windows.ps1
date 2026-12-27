[CmdletBinding(DefaultParameterSetName='Install')]
param(
    [Parameter(Mandatory,ParameterSetName='Install')][string]$Archive,
    [Parameter(Mandatory,ParameterSetName='Install')][ValidatePattern('^[A-Fa-f0-9]{64}$')][string]$Sha256,
    [Parameter(Mandatory,ParameterSetName='Repair')][string]$RepairFor,
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\OfferWinner'),
    [string]$ExpectedVersion
)
$ErrorActionPreference = 'Stop'
# A PowerShell 7 parent can pass a module search path without Windows
# PowerShell's built-in modules to the packaged updater.
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + [IO.Path]::PathSeparator + $env:PSModulePath
$root = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
if (!$root -or $root -eq [IO.Path]::GetPathRoot($root).TrimEnd('\')) { throw 'Choose an application directory.' }
$versions = [IO.Directory]::CreateDirectory((Join-Path $root 'versions')).FullName
$nonce = [guid]::NewGuid().ToString('N')
$stage = Join-Path $versions ('.staging-' + $nonce)
$tempLink = Join-Path $root ($nonce + '.lnk')
$launcher = Join-Path $root 'OfferWinner.lnk'
$legacyLauncher = Join-Path $root 'Interview Assistant.lnk'
$shell = New-Object -ComObject WScript.Shell

function Get-AssistantVersion([string]$directory) {
    # A portable copy can live anywhere. Do not resolve network destinations
    # or identify an application just by its shortcut or executable name.
    if ($directory -notmatch '^[a-z]:[\\/]') { return }
    try {
        $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($directory))
        if ($drive.DriveType -notin @('Fixed','Removable')) { return }
        $package = Join-Path $directory 'resources\app\package.json'
        if (![IO.File]::Exists($package) -or (Get-Item -LiteralPath $package).Length -gt 1MB) { return }
        $metadata = [IO.File]::ReadAllText($package) | ConvertFrom-Json
        $legacyIdentity = $metadata.name -ceq 'interview-copilot' -and $metadata.build.appId -ceq 'com.interview.copilot'
        $currentIdentity = $metadata.name -ceq 'offerwinner' -and $metadata.build.appId -ceq 'com.offerwinner.desktop'
        if (($legacyIdentity -or $currentIdentity) -and
            $metadata.main -ceq 'src/main/main.js' -and $metadata.version -match '^\d+\.\d+\.\d+$' -and
            [IO.File]::Exists((Join-Path $directory 'resources\app\src\main\main.js'))) {
            return [version]$metadata.version
        }
    } catch { return }
}

function Update-UserLaunchers([string]$target, [string[]]$folders = @(
    [Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs')
), [switch]$Portable) {
    $exe = Join-Path $target 'OfferWinner.exe'
    $branded = [IO.File]::Exists($exe)
    if (!$branded) { $exe = Join-Path $target 'Interview Assistant.exe' }
    $current = Get-AssistantVersion $target
    $standardInstall = !$Portable -and $root -eq (Join-Path $env:LOCALAPPDATA 'Programs\OfferWinner')
    $failed = $false
    foreach ($folder in $folders) {
        if (!$folder -or !(Test-Path -LiteralPath $folder -PathType Container)) { continue }
        $found = $false
        foreach ($item in Get-ChildItem -LiteralPath $folder -File -Filter '*.lnk') {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            try {
                $file = $item.FullName
                $link = $shell.CreateShortcut($file)
                $old = $link.TargetPath
                if (!$old -or [IO.Path]::GetFileName($old) -notin @('Interview Assistant.exe','OfferWinner.exe') -or $old -notmatch '^[a-z]:[\\/]') { continue }
                $parent = [IO.Path]::GetDirectoryName($old)
            } catch { continue }
            if ($old -eq $exe) { $found = $true; continue }
            $managed = [IO.Path]::GetDirectoryName($parent) -eq $versions
            if ($Portable -and $managed) { continue }
            $prior = Get-AssistantVersion $parent
            if (!$managed -and (!$prior -or !$current -or $prior -gt $current -or ($prior -eq $current -and (!$branded -or $Portable)))) { continue }
            if ($prior -and $current -and $prior -gt $current) { continue }
            $found = $true
            try {
                if ($link.IconLocation.StartsWith($old + ',', [StringComparison]::OrdinalIgnoreCase)) { $link.IconLocation = $exe + ',0' }
                $link.TargetPath = $exe
                $link.WorkingDirectory = $target
                $link.Save()
                if ($shell.CreateShortcut($file).TargetPath -ne $exe) { $failed = $true; continue }
                if ($branded -and $item.Name -in @('Real Time Interview Copilot.lnk','Interview Assistant.lnk')) {
                    $newName = Join-Path $folder 'OfferWinner.lnk'
                    if (![IO.File]::Exists($newName)) { [IO.File]::Move($file, $newName) }
                }
            } catch { $failed = $true }
        }
        if ($standardInstall -and !$found) {
            foreach ($name in 'OfferWinner.lnk','OfferWinner (Windows).lnk') {
                $file = Join-Path $folder $name
                if (Test-Path -LiteralPath $file) { continue }
                $link = $shell.CreateShortcut($file)
                $link.TargetPath = $exe
                $link.WorkingDirectory = $target
                $link.Save()
                break
            }
        }
    }
    if (!$failed) {
        $marker = if ($branded) { '.offerwinner-launchers' } else { '.launchers-v2' }
        [IO.File]::WriteAllText((Join-Path $target $marker), '')
    }
}

# An upgrade initiated by an older build runs its bundled legacy installer.
if ($PSCmdlet.ParameterSetName -eq 'Repair') {
    $exe = (Resolve-Path -LiteralPath $RepairFor).ProviderPath
    $target = [IO.Path]::GetDirectoryName($exe)
    if ([IO.Path]::GetFileName($exe) -notin @('Interview Assistant.exe','OfferWinner.exe') -or !(Get-AssistantVersion $target)) { return }
    if ([IO.Path]::GetDirectoryName($target) -eq $versions) {
        # Old installers write a root shortcut to the compatibility launcher.
        $legacyExe = Join-Path $target 'Interview Assistant.exe'
        if ([IO.File]::Exists($legacyLauncher) -and $shell.CreateShortcut($legacyLauncher).TargetPath -eq $legacyExe) {
            if ($exe -ne $legacyExe) {
                if ([IO.File]::Exists($launcher)) {
                    $existing = $shell.CreateShortcut($launcher).TargetPath
                    $version = Get-AssistantVersion ([IO.Path]::GetDirectoryName($existing))
                    if (!$version -or $version -gt (Get-AssistantVersion $target)) { return }
                }
                $link = $shell.CreateShortcut($launcher)
                $link.TargetPath = $exe
                $link.WorkingDirectory = $target
                $link.Save()
            }
        } elseif (![IO.File]::Exists($launcher) -or $shell.CreateShortcut($launcher).TargetPath -ne $exe) { return }
        Update-UserLaunchers $target
    } else {
        Update-UserLaunchers $target -Portable
    }
    return
}
$source = (Resolve-Path -LiteralPath $Archive).ProviderPath
$hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
if ($hash -ne $Sha256) { throw 'Archive checksum mismatch. Download the release again.' }
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($source, $stage)
    $meta = Get-Content -LiteralPath (Join-Path $stage 'resources\app\package.json') -Raw | ConvertFrom-Json
    $version = [string]$meta.version
    if ($ExpectedVersion -and $version -cne $ExpectedVersion) { throw 'Unexpected release version.' }
    if ($version -notmatch '^\d+\.\d+\.\d+$' -or !(Test-Path -LiteralPath (Join-Path $stage 'OfferWinner.exe') -PathType Leaf)) { throw 'Incomplete Windows release.' }
    $target = [IO.Path]::GetFullPath((Join-Path $versions ($version + '-' + $hash.Substring(0,12).ToLowerInvariant())))
    if ([IO.Path]::GetDirectoryName($target) -ne $versions -or [IO.Path]::GetDirectoryName($stage) -ne $versions) { throw 'Invalid release path.' }
    if (![IO.Directory]::Exists($target)) {
        for ($attempt=1; $attempt -le 160; $attempt++) {
            try { [IO.Directory]::Move($stage, $target); break }
            catch [IO.IOException] { if ($attempt -eq 160) { throw }; Start-Sleep -Milliseconds 500 }
            catch [UnauthorizedAccessException] { if ($attempt -eq 160) { throw }; Start-Sleep -Milliseconds 500 }
        }
    }
    $link = $shell.CreateShortcut($tempLink)
    $link.TargetPath = Join-Path $target 'OfferWinner.exe'
    $link.WorkingDirectory = $target
    $link.Save()
    if ([IO.File]::Exists($launcher)) {
        $backup = Join-Path $root ($nonce + '.bak')
        [IO.File]::Replace($tempLink, $launcher, $backup)
        [IO.File]::Delete($backup)
    } else { [IO.File]::Move($tempLink, $launcher) }
    Update-UserLaunchers $target
    Write-Output "Installed $version. Open $launcher"
} finally {
    if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stage)) -eq $versions -and (Test-Path -LiteralPath $stage)) {
        try { Remove-Item -LiteralPath $stage -Recurse -Force } catch { Write-Warning "Could not clear the temporary extraction directory: $stage" }
    }
    if ([IO.File]::Exists($tempLink)) { [IO.File]::Delete($tempLink) }
}

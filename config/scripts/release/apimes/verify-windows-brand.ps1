$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:APIMES_RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Only run the installer on a disposable GitHub-hosted Windows runner.'
}

$setup = (Get-Item 'dist/apimes-studio-*-windows-x64-setup.exe').FullName
foreach ($file in @($setup, 'dist/win-unpacked/APIMes Studio.exe')) {
  $info = (Get-Item $file).VersionInfo
  if ($info.FileDescription -cne 'APIMes' -or $info.ProductName -cne 'APIMes') {
    throw "Wrong Windows version resources on $file"
  }
}

function Invoke-SilentInstallStep($file, $arguments) {
  $process = Start-Process $file -ArgumentList $arguments -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "$file exited with $($process.ExitCode)" }
}

$shell = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$menu = [Environment]::GetFolderPath('Programs')
function Assert-Link($path, $target) {
  if (!(Test-Path $path) -or $shell.CreateShortcut($path).TargetPath -ne $target) {
    throw "Expected $path to open $target"
  }
}

Invoke-SilentInstallStep $setup '/S'
$exe = $shell.CreateShortcut("$menu\APIMes.lnk").TargetPath
if (!(Test-Path $exe) -or (Split-Path $exe -Leaf) -ne 'APIMes Studio.exe') { throw "Unexpected target $exe" }
$dir = Split-Path $exe
$uninstall = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' |
  Where-Object { $_.UninstallString -like '*Uninstall APIMes Studio.exe*' }
if ($uninstall.DisplayName -cne 'APIMes') { throw 'Unexpected uninstall display name' }
$key = "HKCU:\Software\$($uninstall.PSChildName)"

$runtimeName = node -p "require('./src/shared/runtime/bun-aot-artifacts.ts').bunRuntimeFilename('win32')"
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve runtime name' }
$runtime = "$dir\resources\runtime\bun-aot\$runtimeName"
$legacy = "$dir\resources\runtime\bun-aot\orca-runtime.exe"
function Assert-RuntimeUpgrade {
  if (!(Test-Path $runtime -PathType Leaf) -or (Test-Path $legacy)) {
    throw 'Unexpected runtime after upgrade'
  }
}
Move-Item $runtime $legacy
Invoke-SilentInstallStep $setup '/S'
Assert-RuntimeUpgrade

# Seed the 0.0.3 shortcut layout while keeping the installed updater and uninstaller.
foreach ($folder in @($desktop, $menu)) {
  Assert-Link "$folder\APIMes.lnk" $exe
  Rename-Item "$folder\APIMes.lnk" 'APIMes Studio.lnk'
}
Set-ItemProperty $key ShortcutName 'APIMes Studio'
Move-Item $runtime $legacy
Invoke-SilentInstallStep $setup '/S --updated'
Assert-RuntimeUpgrade
foreach ($folder in @($desktop, $menu)) {
  Assert-Link "$folder\APIMes.lnk" $exe
  if (Test-Path "$folder\APIMes Studio.lnk") { throw "Duplicate shortcut in $folder" }
}

Remove-Item "$desktop\APIMes.lnk"
Rename-Item "$menu\APIMes.lnk" 'APIMes Studio.lnk'
$foreign = $shell.CreateShortcut("$menu\APIMes.lnk")
$foreign.TargetPath = "$env:WINDIR\System32\notepad.exe"
$foreign.Save()
Set-ItemProperty $key ShortcutName 'APIMes Studio'
Invoke-SilentInstallStep $setup '/S --updated'
if (Test-Path "$desktop\APIMes.lnk") { throw 'Deleted desktop shortcut returned' }
Assert-Link "$menu\APIMes Studio.lnk" $exe
Assert-Link "$menu\APIMes.lnk" $foreign.TargetPath
Copy-Item "$menu\APIMes Studio.lnk" "$desktop\APIMes.lnk"
Invoke-SilentInstallStep "$dir\Uninstall APIMes Studio.exe" '/S'
if ((Test-Path "$menu\APIMes Studio.lnk") -or (Test-Path "$desktop\APIMes.lnk")) {
  throw 'Shortcut survived uninstall'
}
Assert-Link "$menu\APIMes.lnk" $foreign.TargetPath

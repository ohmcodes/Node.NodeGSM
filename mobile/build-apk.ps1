# Builds the debug APK. Finds a JDK 17/21 and the Android SDK if JAVA_HOME / ANDROID_HOME are not set.
# Usage (from mobile/): npm run apk      or      powershell -File build-apk.ps1
param([switch]$Release)   # -Release = signed shipping APK (needs keystore.properties, see README)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Test-Jdk($p) { $p -and (Test-Path (Join-Path $p 'bin\java.exe')) }

if (-not (Test-Jdk $env:JAVA_HOME)) {
  $cands = @()
  foreach ($root in 'C:\Java', 'C:\Program Files\Java', 'C:\Program Files\Eclipse Adoptium', 'C:\Program Files\Microsoft') {
    if (Test-Path $root) { $cands += Get-ChildItem $root -Directory | Where-Object { $_.Name -match '(jdk|jre)-?(17|21)' } | Sort-Object Name -Descending | ForEach-Object FullName }
  }
  $cands += 'C:\Program Files\Android\Android Studio\jbr'   # last resort: its JDK may be too new for Gradle 8.2
  $env:JAVA_HOME = $cands | Where-Object { Test-Jdk $_ } | Select-Object -First 1
}
if (-not (Test-Jdk $env:JAVA_HOME)) { throw 'No JDK found. Install JDK 17 or 21 and set JAVA_HOME.' }
Write-Host "JAVA_HOME = $env:JAVA_HOME"

if (-not $env:ANDROID_HOME -or -not (Test-Path $env:ANDROID_HOME)) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path $env:ANDROID_HOME)) { throw 'Android SDK not found. Install Android Studio or set ANDROID_HOME.' }
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
Write-Host "ANDROID_HOME = $env:ANDROID_HOME"

npx cap sync android
if ($LASTEXITCODE) { throw 'cap sync failed' }
Push-Location android
$task = if ($Release) { 'assembleRelease' } else { 'assembleDebug' }
try { & .\gradlew.bat $task; if ($LASTEXITCODE) { throw 'gradle failed' } } finally { Pop-Location }
if ($Release) { Write-Host "`nAPK: $PSScriptRoot\android\app\build\outputs\apk\release\app-release.apk" }
else { Write-Host "`nAPK: $PSScriptRoot\android\app\build\outputs\apk\debug\app-debug.apk" }

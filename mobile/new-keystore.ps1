# Creates the signing key for the shipping APK (once). KEEP nodegsm-release.jks AND ITS PASSWORDS SAFE:
# updates must be signed with the same key. It is gitignored; never commit it.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (Test-Path nodegsm-release.jks) { throw 'nodegsm-release.jks already exists; not overwriting it.' }
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = (Get-ChildItem 'C:\Java' -Directory | Where-Object { Test-Path "$($_.FullName)\bin\keytool.exe" } | Select-Object -First 1).FullName }
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
& $keytool -genkeypair -v -keystore nodegsm-release.jks -alias nodegsm -keyalg RSA -keysize 2048 -validity 10000
if ($LASTEXITCODE) { throw 'keytool failed' }
@"
storeFile=../nodegsm-release.jks
storePassword=CHANGE-ME
keyAlias=nodegsm
keyPassword=CHANGE-ME
"@ | Set-Content keystore.properties -Encoding ascii
Write-Host "`nNow edit mobile\keystore.properties and put the passwords you just typed, then run: npm run apk:release"

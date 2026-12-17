# Creates the signing key for the shipping APK (once) AND writes keystore.properties with the same password,
# so the two can never disagree. KEEP nodegsm-release.jks AND THE PASSWORD SAFE: updates must be signed with the same key.
# Both files are gitignored; never commit them.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (Test-Path nodegsm-release.jks) { throw 'nodegsm-release.jks already exists; not overwriting it. Delete it (and keystore.properties) first if you really want a new key.' }
if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME\bin\keytool.exe")) {
  $env:JAVA_HOME = (Get-ChildItem 'C:\Java' -Directory | Where-Object { Test-Path "$($_.FullName)\bin\keytool.exe" } | Select-Object -First 1).FullName
}
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'

function Read-Plain($prompt) {
  $s = Read-Host $prompt -AsSecureString
  [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
}
$pw = Read-Plain 'Choose a password (at least 8 characters; avoid \ # ! : and spaces)'
if ($pw.Length -lt 8 -or $pw -match '[\\#!: ]') { throw 'Password too short or contains \ # ! : or a space.' }
if ($pw -ne (Read-Plain 'Repeat the password')) { throw 'The passwords do not match.' }

& $keytool -genkeypair -noprompt -keystore nodegsm-release.jks -alias nodegsm -keyalg RSA -keysize 2048 -validity 10000 `
  -storepass $pw -keypass $pw -dname 'CN=NodeGSM, O=NodeGSM, C=US'
if ($LASTEXITCODE) { throw 'keytool failed' }

@"
storeFile=nodegsm-release.jks
storePassword=$pw
keyAlias=nodegsm
keyPassword=$pw
"@ | Set-Content keystore.properties -Encoding ascii
Write-Host "`nDone. Back up nodegsm-release.jks and your password. Now run: npm run apk:release"

[CmdletBinding(DefaultParameterSetName = 'Install')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Install')]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.:-]*$')]
    [string]$DeviceSerial,

    [Parameter(Mandatory, ParameterSetName = 'Inspect')]
    [switch]$VerifyOnly,

    [Parameter(Mandatory, ParameterSetName = 'Inspect')]
    [string]$Apk
)

$ErrorActionPreference = 'Stop'
$syntheticId = 'com.onenie.control.synthetic'
$project = Split-Path -Parent $PSScriptRoot
$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }

function Assert-SyntheticManifest([string[]]$Badging) {
    $packageLines = @($Badging | Where-Object { $_ -cmatch '^package:' })
    if ($packageLines.Count -ne 1 -or $packageLines[0] -cnotmatch "^package: name='([^']+)'(?:\s|$)") {
        throw 'No se pudo verificar el paquete del manifiesto de la APK.'
    }
    if ($Matches[1] -cne $syntheticId) {
        throw "APK rechazada. Su paquete es $($Matches[1]). Se requiere $syntheticId."
    }
}

$aapt = Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'aapt.exe' } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $aapt) { throw 'Falta aapt.exe en Android SDK Build Tools.' }

if ($PSCmdlet.ParameterSetName -eq 'Install') {
    $android = Join-Path $project 'android'
    $gradleConfig = Get-Content -LiteralPath (Join-Path $android 'app\build.gradle')
    $ids = @($gradleConfig | Where-Object { $_ -cmatch '^\s*applicationId\s' })
    if ($ids.Count -ne 1 -or $ids[0] -cnotmatch '^\s*applicationId\s+[''"]com\.onenie\.control\.synthetic[''"]\s*$') {
        throw 'El proyecto nativo no identifica la variante sintetica. Use una copia de pruebas con android/ sintetico.'
    }
    $adb = Join-Path $sdk 'platform-tools\adb.exe'
    $deviceState = & $adb -s $DeviceSerial get-state
    if ($LASTEXITCODE -ne 0 -or $deviceState -cne 'device') { throw 'El dispositivo indicado no esta disponible.' }

    $previousVariant = $env:ONENIE_SYNTHETIC_TEST
    Push-Location -LiteralPath $android
    try {
        $env:ONENIE_SYNTHETIC_TEST = '1'
        & '.\gradlew.bat' --offline ':app:assembleDebug' '-PreactNativeArchitectures=arm64-v8a'
        if ($LASTEXITCODE -ne 0) { throw 'Fallo la compilacion sintetica.' }
    } finally {
        $env:ONENIE_SYNTHETIC_TEST = $previousVariant
        Pop-Location
    }
    $Apk = Join-Path $android 'app\build\outputs\apk\debug\app-debug.apk'
}

# Share only for reading. Keep the same APK protected through manifest inspection and install.
$apkPath = (Get-Item -LiteralPath $Apk -ErrorAction Stop).FullName
$lock = [IO.File]::Open($apkPath, 'Open', 'Read', 'Read')
try {
    $badging = & $aapt dump badging $apkPath
    if ($LASTEXITCODE -ne 0) { throw 'aapt no pudo leer el manifiesto de la APK.' }
    Assert-SyntheticManifest $badging
    Write-Output "Paquete verificado: $syntheticId"
    if ($PSCmdlet.ParameterSetName -eq 'Install') {
        & $adb -s $DeviceSerial install -r $apkPath
        if ($LASTEXITCODE -ne 0) { throw 'Fallo la instalacion de la variante sintetica.' }
    }
} finally {
    $lock.Dispose()
}

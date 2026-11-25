# Ejecutar desde PowerShell con JDK y Android SDK instalados:
# ./tests/synthetic-inventory/instrumentation/reproducir.ps1 -Serial <serial ADB>
param([Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9._:-]+$')][string]$Serial)
$ErrorActionPreference = 'Stop'
function Run($program, [string[]]$arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "Falló $program (código $LASTEXITCODE)." }
}
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$bt = Join-Path $sdk 'build-tools/36.0.0'
$platform = Join-Path $sdk 'platforms/android-36/android.jar'
$adb = Join-Path $sdk 'platform-tools/adb.exe'
$out = Join-Path $env:TEMP ('onenie-qr-' + [guid]::NewGuid().ToString('N'))
$target = 'com.onenie.control.synthetic'
$runner = "$target.qrtest"
$key = (Resolve-Path -LiteralPath "$PSScriptRoot/../../../android/app/debug.keystore").Path
New-Item -ItemType Directory -Path $out,"$out/classes","$out/dex","$out/assets" | Out-Null
Copy-Item -LiteralPath "$PSScriptRoot/../vin-001.png" -Destination "$out/assets/vin-001.png"
Run javac.exe @('--release','8','-encoding','UTF-8','-cp',$platform,'-d',"$out/classes","$PSScriptRoot/SyntheticQrTest.java")
Run "$bt/d8.bat" @('--min-api','24','--lib',$platform,'--output',"$out/dex","$out/classes/com/onenie/control/synthetic/qrtest/SyntheticQrTest.class")
Run "$bt/aapt2.exe" @('link','--manifest',"$PSScriptRoot/AndroidManifest.xml",'-I',$platform,'-A',"$out/assets",'-o',"$out/unsigned.apk")
Run jar.exe @('uf',"$out/unsigned.apk",'-C',"$out/dex",'classes.dex')
Run "$bt/zipalign.exe" @('-f','4',"$out/unsigned.apk","$out/aligned.apk")
# La clave de depuración de Android utiliza la contraseña pública estándar.
Run "$bt/apksigner.bat" @('sign','--ks',$key,'--ks-key-alias','androiddebugkey','--ks-pass','pass:android','--key-pass','pass:android','--out',"$out/qa.apk","$out/aligned.apk")
$path = Run $adb @('-s',$Serial,'shell','pm','path',$target)
if ($path -isnot [string] -or $path.Trim() -notmatch '^package:(/data/app/[^:\s]+/base\.apk)$') { throw 'El target sintético debe estar instalado con una sola APK.' }
Run $adb @('-s',$Serial,'pull',$Matches[1],"$out/installed.apk")
$installedId = Run "$bt/aapt2.exe" @('dump','packagename',"$out/installed.apk")
$runnerId = Run "$bt/aapt2.exe" @('dump','packagename',"$out/qa.apk")
$manifest = (Run "$bt/aapt2.exe" @('dump','xmltree',"$out/qa.apk",'--file','AndroidManifest.xml')) -join [Environment]::NewLine
if ($installedId.Trim() -cne $target -or $runnerId.Trim() -cne $runner -or $manifest -notmatch 'targetPackage[^\r\n]*="com\.onenie\.control\.synthetic"') { throw 'El paquete o el target no coinciden.' }
function Digest($apk) {
    $entry = Run "$bt/apksigner.bat" @('verify','--print-certs',$apk) | Select-String '^Signer #1 certificate SHA-256 digest: ([a-fA-F0-9]{64})$'
    if (!$entry) { throw 'Firma no verificable.' }
    return $entry.Matches[0].Groups[1].Value
}
if ((Digest "$out/installed.apk") -cne (Digest "$out/qa.apk")) { throw 'Las firmas no coinciden.' }
Run $adb @('-s',$Serial,'install','-r',"$out/qa.apk")
$result = Run $adb @('-s',$Serial,'shell','am','instrument','-w',"$runner/.SyntheticQrTest")
$result
if ($result -notcontains 'INSTRUMENTATION_RESULT: result=PASS: one QR decoded as SYNTH000000000001' -or $result -notcontains 'INSTRUMENTATION_CODE: -1') { throw 'Prueba de decodificación fallida.' }

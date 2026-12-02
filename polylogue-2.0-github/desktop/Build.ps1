param([string]$Sdk, [string]$Output = $PSScriptRoot)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$managed = $native = $PSScriptRoot
if ($Sdk) {
    $Sdk = (Resolve-Path -LiteralPath $Sdk).Path
    $managed = Join-Path $Sdk 'lib\net462'
    $native = Join-Path $Sdk 'runtimes\win-x64\native'
}
$files = @(
    (Join-Path $managed 'Microsoft.Web.WebView2.Core.dll'),
    (Join-Path $managed 'Microsoft.Web.WebView2.WinForms.dll'),
    (Join-Path $native 'WebView2Loader.dll')
)
foreach ($file in $files) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing WebView2 SDK file: $file" }
}
New-Item -ItemType Directory -Path $Output -Force | Out-Null
$application = Join-Path $Output 'Polylogue.exe'
$compilerArgs = @(
    '/nologo', '/utf8output', '/codepage:65001', '/target:winexe', '/platform:x64', "/out:$application",
    '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll', '/r:System.Security.dll', "/r:$($files[0])", "/r:$($files[1])",
    "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')", "/win32icon:$(Join-Path $PSScriptRoot 'Polylogue.ico')",
    (Join-Path $PSScriptRoot 'Polylogue.cs'), (Join-Path $PSScriptRoot 'Controls.cs')
)
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'Polylogue desktop build failed.' }
$outputPath = (Resolve-Path -LiteralPath $Output).Path
foreach ($file in $files) {
    if ((Split-Path -Parent $file) -ne $outputPath) {
        Copy-Item -LiteralPath $file -Destination $outputPath -Force
    }
}

param([Parameter(Mandatory=$true)][string]$Payload, [Parameter(Mandatory=$true)][string]$Output)
$ErrorActionPreference = 'Stop'
$Payload = (Resolve-Path -LiteralPath $Payload).Path
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler '/nologo' '/utf8output' '/codepage:65001' '/target:winexe' '/platform:x64' "/out:$Output" "/win32manifest:$PSScriptRoot\app.manifest" "/resource:$Payload,Polylogue.payload" '/r:System.Windows.Forms.dll' '/r:System.IO.Compression.dll' '/r:System.IO.Compression.FileSystem.dll' '/r:Microsoft.CSharp.dll' (Join-Path $PSScriptRoot 'Setup.cs')
if ($LASTEXITCODE -ne 0) { throw 'Polylogue installer build failed.' }

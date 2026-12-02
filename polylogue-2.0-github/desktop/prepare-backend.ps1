$ErrorActionPreference = 'Stop'
$backend = Join-Path (Split-Path -Parent $PSScriptRoot) 'backend'
$python = Join-Path $backend '.venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $python)) {
    & py -3.12 -m venv (Join-Path $backend '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 is required.' }
}
& $python -m pip install $backend
if ($LASTEXITCODE -ne 0) { throw 'Could not install the Polylogue backend dependencies.' }

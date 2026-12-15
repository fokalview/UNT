# Installs Clareza's free natural voice (Kokoro, Apache 2.0) for this computer, into this folder:
#   venv\    a private Python environment with kokoro-onnx and soundfile from PyPI
#   models\  kokoro-v1.0.int8.onnx and voices-v1.0.bin from the kokoro-onnx releases on GitHub (about 120 MB)
# Needs Python 3.10 or newer. Run once:  powershell -ExecutionPolicy Bypass -File Tools\tts\Install-Voice.ps1
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$here = $PSScriptRoot
if (-not (Test-Path "$here\venv\Scripts\python.exe")) { python -m venv "$here\venv" }
& "$here\venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q kokoro-onnx soundfile
New-Item -ItemType Directory -Force "$here\models" | Out-Null
$base = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/'
foreach ($f in 'kokoro-v1.0.int8.onnx', 'voices-v1.0.bin') { if (-not (Test-Path "$here\models\$f")) { Invoke-WebRequest ($base + $f) -OutFile "$here\models\$f" } }
"Voice installed: " + ((Get-ChildItem "$here\models" | ForEach-Object { $_.Name + ' ' + [math]::Round($_.Length / 1MB) + ' MB' }) -join ', ')

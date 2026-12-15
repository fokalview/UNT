param([switch]$EnableAI, [switch]$Hall)
$ErrorActionPreference = 'Stop'
$projectDir = $PSScriptRoot
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } else { Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' }
if (-not (Test-Path -LiteralPath $nodePath)) { throw 'Install Node.js 22 or newer, then run this launcher again.' }
if ($EnableAI) {
    $env:OPENAI_MODEL = Read-Host 'OpenAI model ID with Structured Outputs support'
    $secret = Read-Host 'OpenAI API key (hidden; used only for this session)' -AsSecureString
    $secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try { $env:OPENAI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer) }
}
$existing = $false
try { $health = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:47831/health' -ContentType 'application/json' -Body '{}' -TimeoutSec 2; $existing = $health.ready } catch {}
if ($existing -and ($health.serviceVersion -ne 4 -or !$health.accountsReady)) { throw "An older Clareza service is running on port 47831. Close the previous Clareza launcher/session and relaunch this version. This service cannot sign you in." }
if ($existing -and $EnableAI) { throw 'A Clareza service is already running. Close the previous Clareza launcher/session before enabling AI.' }
$serviceProcess = $null; $voiceProcess = $null; $hallProcess = $null
try {
    # The free natural voice (Tools\tts, installed by Install-Voice.ps1). Without it narration uses the Windows voice.
    $voicePython = Join-Path $projectDir 'Tools\tts\venv\Scripts\python.exe'
    if (-not $existing -and -not $env:CLAREZA_TTS_URL -and (Test-Path -LiteralPath $voicePython) -and (Test-Path -LiteralPath (Join-Path $projectDir 'Tools\tts\models\voices-v1.0.bin'))) {
        $env:CLAREZA_TTS_KEY = [Convert]::ToBase64String((1..24 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
        $voiceProcess = Start-Process -FilePath $voicePython -ArgumentList ('"' + (Join-Path $projectDir 'Tools\tts\kokoro_server.py') + '"'), '--port', '47832' -WindowStyle Hidden -PassThru
        for ($attempt = 0; $attempt -lt 60; $attempt++) { Start-Sleep -Milliseconds 500; try { if ((Invoke-RestMethod -Uri 'http://127.0.0.1:47832/health' -TimeoutSec 1).ready) { break } } catch {} }
        $env:CLAREZA_TTS_URL = 'http://127.0.0.1:47832/v1'; $env:CLAREZA_TTS_MODEL = 'kokoro'; if (-not $env:CLAREZA_TTS_VOICE) { $env:CLAREZA_TTS_VOICE = 'am_michael' }
    }
    if (-not $existing) {
        $serviceProcess = Start-Process -FilePath $nodePath -ArgumentList ('"' + (Join-Path $projectDir 'Service\server.js') + '"') -WindowStyle Hidden -PassThru
        $ready = $false
        for ($attempt = 0; $attempt -lt 20; $attempt++) {
            Start-Sleep -Milliseconds 250
            try { $ready = (Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:47831/health' -ContentType 'application/json' -Body '{}' -TimeoutSec 1).ready; if ($ready) { break } } catch {}
        }
        if (-not $ready) { throw 'The local narration/AI service did not start.' }
    }
    # The hall server (Server\server.js): accounts, friends, parties and the hall itself, for the app and the web lobby
    # (http://127.0.0.1:8787/lobby). Its database lives beside the local accounts, outside the application folder.
    # Set CLAREZA_SERVER to use a hall server somewhere else instead.
    if (-not $env:CLAREZA_SERVER) {
        $hallUp = $false; try { Invoke-RestMethod -Uri 'http://127.0.0.1:8787/v1/voice/config' -TimeoutSec 2 | Out-Null; $hallUp = $true } catch { if ($_.Exception.Response) { $hallUp = $true } }
        if (-not $hallUp) {
            $dataDir = Join-Path $env:LOCALAPPDATA 'Clareza\Server'; New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
            $env:CLAREZA_DB = Join-Path $dataDir 'clareza.db'
            $hallProcess = Start-Process -FilePath $nodePath -ArgumentList ('"' + (Join-Path $projectDir 'Server\server.js') + '"') -WindowStyle Hidden -PassThru
            for ($attempt = 0; $attempt -lt 40; $attempt++) { Start-Sleep -Milliseconds 250; try { Invoke-RestMethod -Uri 'http://127.0.0.1:8787/v1/voice/config' -TimeoutSec 1 | Out-Null; break } catch { if ($_.Exception.Response) { break } } }
        }
    }
    # The service already inherited its key; keep it out of the Unity process.
    Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:CLAREZA_TTS_KEY -ErrorAction SilentlyContinue
    $appArgs = @(); if ($Hall) { $appArgs += '--hall' }
    if ($appArgs.Count) { Start-Process -FilePath (Join-Path $projectDir 'Build\Windows\Clareza.exe') -ArgumentList $appArgs -Wait } else { Start-Process -FilePath (Join-Path $projectDir 'Build\Windows\Clareza.exe') -Wait }
} finally {
    if ($null -ne $serviceProcess -and -not $serviceProcess.HasExited) { Stop-Process -Id $serviceProcess.Id -ErrorAction SilentlyContinue }
    if ($null -ne $voiceProcess -and -not $voiceProcess.HasExited) { Stop-Process -Id $voiceProcess.Id -ErrorAction SilentlyContinue }
    if ($null -ne $hallProcess -and -not $hallProcess.HasExited) { Stop-Process -Id $hallProcess.Id -ErrorAction SilentlyContinue }
    if ($EnableAI) { Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue }
}


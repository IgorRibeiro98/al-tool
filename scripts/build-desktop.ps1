<#
    ---------------------------------------------------------------------------
    Build do app desktop AL-Tool para Windows.

    Gera, em ordem:
      1. Frontend (Vite)               -> apps\client\dist
      2. Sidecar Python (PyInstaller)  -> packaging\dist\altool-sidecar
      3. Shell Electron (tsc)          -> apps\desktop\dist\main.js
      4. Instalador (electron-builder) -> apps\desktop\dist\*.exe (NSIS)

    IMPORTANTE: o PyInstaller NAO faz cross-compile. Este script deve rodar
    NUMA MAQUINA WINDOWS para produzir um instalador Windows. Para Linux/macOS
    use scripts/build-desktop.sh.

    Uso (PowerShell):
      .\scripts\build-desktop.ps1                 # build completo
      .\scripts\build-desktop.ps1 -SkipDeps       # nao reinstala deps do backend
      .\scripts\build-desktop.ps1 -SkipSidecar    # reaproveita o sidecar ja buildado
      .\scripts\build-desktop.ps1 -Clean          # limpa artefatos antes de buildar

    Se a execucao de scripts estiver bloqueada, rode antes:
      Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
    ---------------------------------------------------------------------------
#>
[CmdletBinding()]
param(
    [switch]$SkipDeps,
    [switch]$SkipSidecar,
    [switch]$Clean
)

$ErrorActionPreference = 'Stop'

# --- localizacao e navegacao -----------------------------------------------
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $ScriptDir
Set-Location $Root

# --- helpers ---------------------------------------------------------------
function Step($msg) { Write-Host "==> $msg" -ForegroundColor Green }
function Info($msg) { Write-Host "    $msg" -ForegroundColor DarkGray }
function Fail($msg) { Write-Host "ERRO: $msg" -ForegroundColor Red; exit 1 }
# Roda um comando nativo e aborta se o exit code for != 0.
function Invoke-Native($file, [string[]]$cmdArgs) {
    & $file @cmdArgs
    if ($LASTEXITCODE -ne 0) { Fail "'$file $($cmdArgs -join ' ')' falhou (exit $LASTEXITCODE)." }
}

Write-Host "AL-Tool - build desktop para Windows (.exe NSIS)" -ForegroundColor White
Info "raiz do projeto: $Root"
Write-Host ""

# --- pre-requisitos --------------------------------------------------------
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail "node nao encontrado no PATH." }
if (-not (Get-Command npm  -ErrorAction SilentlyContinue)) { Fail "npm nao encontrado no PATH." }

$PythonBin = if ($env:PYTHON_BIN) { $env:PYTHON_BIN } else { 'python' }
if (-not (Get-Command $PythonBin -ErrorAction SilentlyContinue)) {
    Fail "$PythonBin nao encontrado no PATH (defina `$env:PYTHON_BIN)."
}

$VenvDir = Join-Path $Root 'backend\.venv'
$VenvPy  = Join-Path $VenvDir 'Scripts\python.exe'

# --- 0. limpeza opcional ---------------------------------------------------
if ($Clean) {
    Step "Limpando artefatos anteriores"
    'apps\client\dist', 'apps\desktop\dist', 'packaging\dist', 'packaging\build' | ForEach-Object {
        if (Test-Path $_) { Remove-Item -Recurse -Force $_ }
    }
    Info "removidos: apps\client\dist, apps\desktop\dist, packaging\dist, packaging\build"
}

# --- 1. dependencias JS ----------------------------------------------------
if (-not $SkipDeps) {
    Step "Instalando dependencias JS (npm workspaces)"
    Invoke-Native 'npm' @('install')
} else {
    Info "-SkipDeps: pulando npm install"
}

# --- 2. venv + dependencias Python -----------------------------------------
if (-not $SkipSidecar) {
    if (-not (Test-Path $VenvPy)) {
        Step "Criando virtualenv do backend"
        Invoke-Native $PythonBin @('-m', 'venv', $VenvDir)
    }
    if (-not $SkipDeps) {
        Step "Instalando backend + PyInstaller na venv"
        Invoke-Native $VenvPy @('-m', 'pip', 'install', '--upgrade', 'pip')
        Invoke-Native $VenvPy @('-m', 'pip', 'install', '-e', "$Root\backend[dev]", 'pyinstaller', '-c', "$Root\backend\constraints.txt")
    } else {
        Info "-SkipDeps: pulando pip install"
    }
}

# --- 3. frontend -----------------------------------------------------------
Step "Buildando frontend (Vite)"
Invoke-Native 'npm' @('run', 'client:build')

# --- 4. sidecar Python -----------------------------------------------------
if (-not $SkipSidecar) {
    Step "Empacotando sidecar Python (PyInstaller)"
    Invoke-Native $VenvPy @(
        '-m', 'PyInstaller', '--noconfirm',
        '--distpath', "$Root\packaging\dist",
        '--workpath', "$Root\packaging\build",
        "$Root\packaging\altool-sidecar.spec"
    )
    $SidecarBin = Join-Path $Root 'packaging\dist\altool-sidecar\altool-sidecar.exe'
    if (-not (Test-Path $SidecarBin)) { Fail "sidecar nao gerado em $SidecarBin" }
    Info "sidecar OK: $SidecarBin"
} else {
    if (-not (Test-Path (Join-Path $Root 'packaging\dist\altool-sidecar'))) {
        Fail "-SkipSidecar, mas packaging\dist\altool-sidecar nao existe. Rode uma vez sem a flag."
    }
    Info "-SkipSidecar: reaproveitando packaging\dist\altool-sidecar"
}

# --- 5. shell Electron (tsc) -----------------------------------------------
Step "Compilando shell Electron (tsc)"
Invoke-Native 'npm' @('--workspace=apps/desktop', 'run', 'build')

# --- 6. instalador ---------------------------------------------------------
Step "Gerando instalador (electron-builder)"
Invoke-Native 'npm' @('--workspace=apps/desktop', 'run', 'dist')

# --- resumo ----------------------------------------------------------------
Write-Host ""
Step "Build concluido - artefatos em apps\desktop\dist:"
Get-ChildItem 'apps\desktop\dist' -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -in '.exe', '.msi', '.zip' } |
    Format-Table Name, @{Name='Tamanho';Expression={'{0:N1} MB' -f ($_.Length/1MB)}} -AutoSize

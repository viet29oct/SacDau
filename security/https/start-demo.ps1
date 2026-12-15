# start-demo.ps1: bat va kiem tra toan bo stack demo HTTPS cua SacDau tren laptop Viet.
#
#   powershell -ExecutionPolicy Bypass -File security\https\start-demo.ps1             bat cai nao dang tat, roi kiem tra
#   powershell -ExecutionPolicy Bypass -File security\https\start-demo.ps1 -CheckOnly  chi kiem tra, khong bat gi
#
# Chay lai bao nhieu lan cung duoc: cai nao dang chay thi de nguyen.
# (File de ASCII khong dau: PowerShell 5.1 doc sai tieng Viet trong file UTF-8 khong BOM.)
param([switch]$CheckOnly)

$Distro = 'Ubuntu-24.04'
$Domain = 'nguyenserovtrongviet.id.vn'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$DockerExe = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
$script:fail = 0

function Say([bool]$ok, [string]$msg) {
  if ($ok) { Write-Host "[OK]  $msg" -ForegroundColor Green }
  else { Write-Host "[LOI] $msg" -ForegroundColor Red; $script:fail++ }
}
function Test-Port([int]$port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) }
function Test-Docker { docker info --format '{{.ServerVersion}}' 2>$null | Out-Null; return ($LASTEXITCODE -eq 0) }
function Get-KeepAlive {
  Get-CimInstance Win32_Process -Filter "Name='wsl.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'sleep infinity' }
}
function Get-Code([string]$url) { (curl.exe -s -o NUL -m 15 -w '%{http_code}' $url) }
# curl tra ve nhieu dong (vd trang loi 502 HTML cua nginx khi backend tat) thi PowerShell cho ra mang,
# -match tren mang tra ve mang chu khong phai bool -> Say loi va muc do bi bo qua. Gop thanh 1 chuoi.
function Get-Body([string]$url) { (curl.exe -s -m 15 $url) -join "`n" }

if (-not $CheckOnly) {
  Write-Host "== Bat stack demo" -ForegroundColor Cyan

  # 1. Docker Desktop + Postgres/Mosquitto
  if (-not (Test-Docker)) {
    Write-Host "Bat Docker Desktop..."
    Start-Process $DockerExe
    for ($i = 0; $i -lt 36 -and -not (Test-Docker); $i++) { Start-Sleep -Seconds 5 }
  }
  Push-Location $Repo
  docker compose up -d 2>&1 | Out-Null
  Pop-Location

  # 2. Giu Ubuntu WSL luon chay: WSL tat distro khi khong con tien trinh wsl.exe nao,
  #    keo theo nginx va cloudflared. Mot "sleep infinity" an giu no song toi khi tat may.
  if (-not (Get-KeepAlive)) {
    Write-Host "Bat tien trinh giu Ubuntu chay..."
    Start-Process wsl.exe -ArgumentList "-d $Distro -e sleep infinity" -WindowStyle Hidden
    Start-Sleep -Seconds 3
  }
  wsl.exe -d $Distro -u root -e systemctl start nginx cloudflared

  # 3. Backend: cua so rieng, dong cua so la tat backend
  if (-not (Test-Port 3000)) {
    Write-Host "Bat backend trong cua so rieng..."
    $cmd = "Set-Location '$Repo\backend'; `$host.UI.RawUI.WindowTitle = 'SacDau backend - KHONG DONG'; npm start"
    Start-Process powershell -ArgumentList '-NoExit', '-Command', $cmd
    for ($i = 0; $i -lt 30 -and -not (Test-Port 3000); $i++) { Start-Sleep -Seconds 1 }
  }
}

Write-Host "`n== Kiem tra" -ForegroundColor Cyan

# May
$acSleep = (powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE | Select-String 'Current AC') -replace '.*:\s*', ''
Say ($acSleep -eq '0x00000000') "Khong tu ngu khi cam sac (dang: $acSleep)"

# Docker
$dockerOk = Test-Docker
Say $dockerOk 'Docker Desktop'
if ($dockerOk) {
  $names = docker ps --format '{{.Names}}'
  Say ($names -contains 'sacdau_postgres') 'Container sacdau_postgres'
  Say ($names -contains 'sacdau_mosquitto') 'Container sacdau_mosquitto'
}

# Backend
$health = Get-Body 'http://localhost:3000/health'
Say ($health -match '"db":"connected"') "Backend localhost:3000/health"

# Ubuntu WSL
Say ([bool](Get-KeepAlive)) 'Tien trinh giu Ubuntu chay (sleep infinity)'
$svc = (wsl.exe -d $Distro -u root -e systemctl is-active nginx cloudflared) -join ','
Say ($svc -eq 'active,active') "nginx, cloudflared trong Ubuntu ($svc)"

# Tu Internet (qua Cloudflare)
Say ((Get-Code "https://$Domain") -eq '200') "https://$Domain -> 200"
Say ((Get-Code "http://$Domain") -eq '301') "http://$Domain -> 301 sang https"
Say ((Get-Code "https://www.$Domain") -eq '301') "https://www.$Domain -> 301"
$apiHealth = Get-Body "https://api.$Domain/health"
Say ($apiHealth -match '"success":true') "https://api.$Domain/health"

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'TAT CA OK - domain dang chay' -ForegroundColor Green }
else { Write-Host "$($script:fail) muc LOI - xem dong do o tren" -ForegroundColor Red; exit 1 }

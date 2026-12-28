# MyPop-music BaseCore Verification Runner (Windows PowerShell 5.1+)
$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Results = @()
$AnyFail = $false

function Invoke-Check {
  param(
    [string]$Label,
    [scriptblock]$Action
  )
  Write-Host "`n==> $Label" -ForegroundColor Cyan
  try {
    & $Action
    if ($LASTEXITCODE -ne 0) {
      throw "exit code $LASTEXITCODE"
    }
    Write-Host "[PASS] $Label" -ForegroundColor Green
    $script:Results += "[PASS]    $Label"
  } catch {
    Write-Host "[FAIL] $Label ($($_.Exception.Message))" -ForegroundColor Red
    $script:Results += "[FAIL]    $Label ($($_.Exception.Message))"
    $script:AnyFail = $true
  }
}

# Backend checks
Push-Location (Join-Path $RootDir "backend")
try {
  Invoke-Check "backend go vet ./..." { go vet ./... }
  Invoke-Check "backend go test -count=1 ./..." { go test -count=1 ./... }
  Invoke-Check "backend CGO_ENABLED=0 go build (amd64)" {
    $env:CGO_ENABLED = "0"
    $env:GOOS = "linux"
    $env:GOARCH = "amd64"
    $tmp = Join-Path $env:TEMP "mypop-server-amd64"
    try {
      go build -o $tmp ./cmd/server
    } finally {
      Remove-Item -ErrorAction SilentlyContinue $tmp
      Remove-Item Env:GOOS -ErrorAction SilentlyContinue
      Remove-Item Env:GOARCH -ErrorAction SilentlyContinue
      Remove-Item Env:CGO_ENABLED -ErrorAction SilentlyContinue
    }
  }

  if (Get-Command golangci-lint -ErrorAction SilentlyContinue) {
    Invoke-Check "backend golangci-lint run" { golangci-lint run }
  } else {
    $Results += "[BLOCKED] backend golangci-lint (not installed locally)"
  }

  if (Get-Command govulncheck -ErrorAction SilentlyContinue) {
    Invoke-Check "backend govulncheck ./..." { govulncheck ./... }
  } else {
    $Results += "[BLOCKED] backend govulncheck (not installed locally)"
  }

  if (Get-Command gcc -ErrorAction SilentlyContinue) {
    Invoke-Check "backend CGO_ENABLED=1 go test -race ./..." {
      $env:CGO_ENABLED = "1"
      try {
        go test -race -count=1 ./...
      } finally {
        Remove-Item Env:CGO_ENABLED -ErrorAction SilentlyContinue
      }
    }
  } else {
    $Results += "[BLOCKED] backend go test -race (gcc not installed locally; runs in Linux CI)"
  }
} finally {
  Pop-Location
}

# Frontend checks
Push-Location (Join-Path $RootDir "apps\web")
try {
  Invoke-Check "web typecheck (tsc --noEmit)" { pnpm run typecheck }
  Invoke-Check "web lint (eslint)" { pnpm run lint }
  Invoke-Check "web test (vitest)" { pnpm run test }
  Invoke-Check "web build (vite build)" { pnpm run build }
} finally {
  Pop-Location
}

# Infra checks
$dockerAvailable = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  $prevEAP = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $null = & docker info 2>&1
    if ($LASTEXITCODE -eq 0) {
      $dockerAvailable = $true
    }
  } finally {
    $ErrorActionPreference = $prevEAP
  }
}
if ($dockerAvailable) {
  $base = Join-Path $RootDir "infra\compose\docker-compose.yml"
  $dev = Join-Path $RootDir "infra\compose\docker-compose.dev.yml"
  $caddy = Join-Path $RootDir "infra\compose\docker-compose.caddy.yml"
  $vps = Join-Path $RootDir "infra\compose\docker-compose.vps.yml"
  Invoke-Check "docker compose config (base)" { docker compose -f $base config -q }
  Invoke-Check "docker compose config (dev)" { docker compose -f $base -f $dev config -q }
  Invoke-Check "docker compose config (caddy)" { docker compose -f $base -f $caddy --profile caddy config -q }
  Invoke-Check "docker compose config (vps)" { docker compose -f $vps config -q }
  Invoke-Check "docker compose config (vps + caddy)" { docker compose -f $vps --profile caddy config -q }
} else {
  $Results += "[BLOCKED] infra docker compose config (Docker daemon offline)"
}

Write-Host "`n=== Verification Summary ===" -ForegroundColor White
$Results | ForEach-Object { Write-Host $_ }

if ($AnyFail) {
  exit 1
}
exit 0

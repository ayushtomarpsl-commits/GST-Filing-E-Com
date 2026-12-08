# Build the web app and deploy it to Cloudflare Pages (project "gst-helper").
# Needs the token saved once by tools\set_cloudflare_token.ps1.
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File tools\deploy_cloudflare.ps1

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$project = 'gst-helper'
$wrangler = 'wrangler@4.171.1'
$root = Split-Path -Parent $PSScriptRoot

if (-not $env:CLOUDFLARE_API_TOKEN) { $env:CLOUDFLARE_API_TOKEN = [Environment]::GetEnvironmentVariable('CLOUDFLARE_API_TOKEN', 'User') }
if (-not $env:CLOUDFLARE_ACCOUNT_ID) { $env:CLOUDFLARE_ACCOUNT_ID = [Environment]::GetEnvironmentVariable('CLOUDFLARE_ACCOUNT_ID', 'User') }
if (-not $env:CLOUDFLARE_API_TOKEN -or -not $env:CLOUDFLARE_ACCOUNT_ID) {
  throw "No Cloudflare token saved. Run tools\set_cloudflare_token.ps1 first."
}
$env:WRANGLER_SEND_METRICS = 'false'
$api = "https://api.cloudflare.com/client/v4/accounts/" + $env:CLOUDFLARE_ACCOUNT_ID + "/pages/projects"
$headers = @{ Authorization = ("Bearer " + $env:CLOUDFLARE_API_TOKEN) }

Push-Location $root
try {
  Write-Host "1/3 Building web/py ..."
  py tools\build_web.py
  if ($LASTEXITCODE -ne 0) { throw "tools\build_web.py failed" }
  if (Test-Path web\_selftest) { throw "Remove web\_selftest before deploying (test files)." }

  Write-Host "2/3 Checking the Pages project '$project' ..."
  $exists = $true
  try { $p = Invoke-RestMethod -Method Get -Uri ($api + "/" + $project) -Headers $headers }
  catch {
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 404) { $exists = $false } else { throw }
  }
  if (-not $exists) {
    Write-Host "   Creating it ..."
    $body = @{ name = $project; production_branch = 'main' } | ConvertTo-Json
    $p = Invoke-RestMethod -Method Post -Uri $api -Headers $headers -ContentType 'application/json' -Body $body
  }
  Write-Host ("   Address: https://" + $p.result.subdomain)

  # Access codes + logs need the D1 database (id in wrangler.toml) and two secret keys (from .dev.vars).
  $toml = [IO.File]::ReadAllText((Join-Path $root 'wrangler.toml'))
  if ($toml -match '00000000-0000-0000-0000-000000000000') {
    throw "The database id in wrangler.toml is still the placeholder. Create the D1 database 'gst-helper-db' first and put its id there."
  }
  if (-not (Test-Path (Join-Path $root '.dev.vars'))) { throw ".dev.vars (ADMIN_KEY, TOKEN_SECRET) is missing." }
  $marker = Join-Path $root '.wrangler\secrets-uploaded.txt'
  if (-not (Test-Path $marker)) {
    Write-Host "   Uploading the secret keys (first deploy only) ..."
    npx --yes $wrangler pages secret bulk .dev.vars --project-name $project
    if ($LASTEXITCODE -ne 0) { throw "Uploading the secret keys failed" }
    New-Item -ItemType Directory -Force (Split-Path $marker) | Out-Null
    [IO.File]::WriteAllText($marker, (Get-Date).ToString('s'))
  }

  Write-Host "3/3 Uploading web/ + API ..."
  npx --yes $wrangler pages deploy web --project-name $project --branch main --commit-dirty=true
  if ($LASTEXITCODE -ne 0) { throw "wrangler pages deploy failed" }
  Write-Host ("Done. Live at https://" + $p.result.subdomain) -ForegroundColor Green
}
finally { Pop-Location }

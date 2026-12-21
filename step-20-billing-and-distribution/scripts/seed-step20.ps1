#Requires -Version 7.1
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Seed','Demo','Embed','PostSeed')][string]$Action,
      [switch]$ExecuteRemote)
$ErrorActionPreference = 'Stop'
if (!$ExecuteRemote) { Write-Host "Dry run $Action. No remote calls or credential reads."; return }
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$env:STEP20_MODE = 'dev'
$env:CLOUDFLARE_ACCOUNT_ID = 'f52d1711723566b5ceb0b8d053a697e8'
& "$PSScriptRoot/neon-step20.ps1" -Action CheckTarget
if ($LASTEXITCODE -ne 0) { throw 'Target check failed' }
$payload = @{}
if ($Action -eq 'Seed') {
  $records = Get-Content -LiteralPath 'C:\dev\step20-test-users.txt' -Raw | ConvertFrom-Json
  $payload.emails = @(foreach ($role in 'Shared admin','Shared member','Enterprise admin') {
    $row = @($records | Where-Object { $_.role -ceq $role })
    if ($row.Count -ne 1) { throw 'Missing or ambiguous test identity' }
    $row[0].email
  })
  $records = $null
  $row = $null
}
$payload.owner = Read-Host 'Step 20 neondb_owner password' -MaskInput
if ($Action -eq 'Embed') { $payload.token = Read-Host 'Workers AI API token for the Step 20 account' -MaskInput }
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$payload | ConvertTo-Json -Compress | node scripts/seed-step20.mjs --execute-remote $Action
if ($LASTEXITCODE -ne 0) { throw "Step 20 $Action failed. Stop and inspect the error before continuing." }

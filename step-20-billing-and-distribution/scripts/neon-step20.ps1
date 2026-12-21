#Requires -Version 7.1
[CmdletBinding()]
param([ValidateSet('CheckTarget','Migrate','Verify','PreDeploy','RotateConnector','CheckConnector')][string]$Action='CheckTarget',
      [switch]$ExecuteRemote)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$t = Get-Content -Raw -LiteralPath resource-targets.json | ConvertFrom-Json
if ($t.neonProjectId -ne 'shy-tree-03096015' -or $t.neonBranchName -ne 'step-20' -or
    $t.neonBranchId -ne 'br-twilight-rain-bihh0im5' -or $t.neonComputeId -ne 'ep-floral-field-bieymmw7' -or
    $t.neonHost -ne 'ep-floral-field-bieymmw7.c-5.ap-southeast-1.aws.neon.tech') { throw 'Unexpected local Neon target' }

if ($Action -in 'RotateConnector','CheckConnector') {
  if (!$ExecuteRemote) {
    if ($Action -eq 'CheckConnector') { node scripts/rotate-connector.mjs check }
    else { node scripts/rotate-connector.mjs }
    if ($LASTEXITCODE -ne 0) { throw 'Offline rotation check failed' }
    return
  }
  if ($Action -eq 'CheckConnector') {
    & "$PSScriptRoot/neon-step20.ps1" -Action CheckTarget
    if ($LASTEXITCODE -ne 0) { throw 'Neon target check failed' }
    try {
      $candidate = Read-Host 'Candidate Step 20 connector password' -MaskInput
      if ($candidate -cnotmatch '\A[!-~]{12,256}\z') { throw 'Invalid candidate format' }
      $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
      @{connector=$candidate} | ConvertTo-Json -Compress |
        node scripts/rotate-connector.mjs check --execute-remote
      if ($LASTEXITCODE -ne 0) { throw 'CheckConnector stopped. See the diagnostic above. No changes made.' }
    } finally { $candidate = $null }
    return
  }
  node scripts/rotate-connector.mjs preflight --execute-remote
  if ($LASTEXITCODE -ne 0) { throw 'Rotation preflight failed. No password change attempted.' }
  try {
    $apiKey = Read-Host 'Neon API key with access to reset the Step 20 role' -MaskInput
    if ([string]::IsNullOrWhiteSpace($apiKey)) { throw 'Missing Neon API key' }
    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    @{apiKey=$apiKey} | ConvertTo-Json -Compress |
      node scripts/rotate-connector.mjs rotate --execute-remote
    if ($LASTEXITCODE -ne 0) { throw 'Rotation stopped. Check the last completed stage before taking further action.' }
  } finally {
    $apiKey = $null
  }
  return
}

function Get-Step20Metadata([string]$path) {
  $json = npx.cmd --yes --package=neon@9.15.5 neon api "/projects/shy-tree-03096015/$path" --method GET --output json
  if ($LASTEXITCODE -ne 0) { throw "Neon metadata command failed with exit $LASTEXITCODE" }
  return ($json -join [Environment]::NewLine | ConvertFrom-Json)
}
$b = (Get-Step20Metadata 'branches/br-twilight-rain-bihh0im5').branch
if ($b.name -ne 'step-20' -or $b.id -ne $t.neonBranchId -or $b.project_id -ne $t.neonProjectId -or
    $b.parent_id -ne 'br-cool-rain-bi9jlkbl' -or $b.current_state -ne 'ready') { throw 'Unexpected Neon branch' }
$dbs = (Get-Step20Metadata 'branches/br-twilight-rain-bihh0im5/databases').databases
foreach ($name in 'neondb','stockroom_enterprise') {
  if (@($dbs | Where-Object { $_.name -eq $name -and $_.branch_id -eq $b.id -and $_.owner_name -eq 'neondb_owner' }).Count -ne 1) {
    throw "Unverified database $name"
  }
}
$ep = (Get-Step20Metadata 'endpoints/ep-floral-field-bieymmw7').endpoint
if ($ep.id -ne $t.neonComputeId -or $ep.host -ne $t.neonHost -or $ep.branch_id -ne $b.id -or
    $ep.project_id -ne $b.project_id -or $ep.type -ne 'read_write') { throw 'Unexpected Neon compute' }
Write-Host "PASS target $($b.name) $($b.id) $($ep.host) neondb + stockroom_enterprise"
if ($Action -eq 'CheckTarget') { return }

# Keep passwords off the command line and filesystem. Use a separate pwsh process.
$owner = Read-Host 'Step 20 neondb_owner password' -MaskInput
$connector = Read-Host 'Step 20 connector password (save this for both Hyperdrives)' -MaskInput
if (!$owner -or $connector -cnotmatch '^[A-Za-z0-9]{32,128}$' -or $owner -ceq $connector) {
  throw 'Use distinct values and a 32-128 character random alphanumeric connector password'
}
if ($Action -eq 'Migrate' -and (Read-Host 'Repeat connector password' -MaskInput) -cne $connector) {
  throw 'Passwords differ. No SQL executed.'
}
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$payload = @{owner=$owner;connector=$connector} | ConvertTo-Json -Compress
if ($Action -eq 'PreDeploy') {
  $payload | node scripts/check-remote-tenancy.mjs --execute-remote --masked-input
} else {
  $payload | node scripts/neon-step20.mjs $Action
}
if ($LASTEXITCODE -ne 0) { throw "Step 20 $Action stopped. Do not retry before reviewing the failure." }

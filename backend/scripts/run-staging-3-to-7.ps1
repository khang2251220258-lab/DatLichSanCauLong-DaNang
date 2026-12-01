[CmdletBinding()]
param(
  [ValidateSet('Preflight','Apply')][string]$Mode = 'Preflight',
  [string]$Approval = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$backendRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$securePassword = $null
$bstr = [IntPtr]::Zero
$plainPassword = $null
$databaseUrl = $null
$sensitiveNames = @('STAGING_37_DATABASE_URL','STAGING_37_ONE_SHOT_APPROVAL','DATABASE_URL','DIRECT_URL')

try {
  foreach ($name in @('STAGING_37_PROJECT_REF','STAGING_37_EXPECTED_HOST','STAGING_37_EXPECTED_DATABASE',
    'STAGING_37_EXPECTED_USER','STAGING_37_TARGET_FINGERPRINT','STAGING_37_CA_PATH',
    'STAGING_37_BASELINE_MANIFEST_PATH','STAGING_37_BASELINE_MANIFEST_SHA256','STAGING_37_BASELINE_APPROVAL_PATH',
    'STAGING_37_REPOSITORY_COMMIT')) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name,'Process'))) {
      throw "STAGING_37_CONFIGURATION_MISSING:$name"
    }
  }
  if ($env:STAGING_37_PROJECT_REF -eq 'bbjziuzimhvqqxzmsenq') { throw 'PRODUCTION_PROJECT_REJECTED' }
  if ($env:STAGING_37_EXPECTED_DATABASE -eq 'booking_v3_demo') { throw 'LOCAL_DEMO_REJECTED' }
  $securePassword = Read-Host 'Staging migration role password' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $escaped = [Uri]::EscapeDataString($plainPassword)
  $databaseUrl = "postgresql://$($env:STAGING_37_EXPECTED_USER):$escaped@$($env:STAGING_37_EXPECTED_HOST):5432/$($env:STAGING_37_EXPECTED_DATABASE)"
  $env:STAGING_37_DATABASE_URL = $databaseUrl
  Set-Location $backendRoot
  if ($Mode -eq 'Preflight') {
    npm.cmd run verify:staging:3-to-7:pre
  } else {
    if ($Approval -cne 'I_APPROVE_ONE_STAGING_3_TO_7_REHEARSAL') { throw 'STAGING_37_APPROVAL_REQUIRED' }
    foreach ($name in @('STAGING_37_BACKUP_EVIDENCE_PATH','STAGING_37_PREFLIGHT_ARTIFACT_PATH')) {
      if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name,'Process'))) {
        throw "STAGING_37_CONFIGURATION_MISSING:$name"
      }
    }
    $env:STAGING_37_ONE_SHOT_APPROVAL = $Approval
    npm.cmd run migrate:staging:3-to-7
  }
  if ($LASTEXITCODE -ne 0) { throw "STAGING_37_PROCESS_BLOCKED:$LASTEXITCODE" }
} finally {
  foreach ($name in $sensitiveNames) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
  $databaseUrl = $null; $plainPassword = $null; $escaped = $null
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  if ($null -ne $securePassword) { $securePassword.Dispose() }
}

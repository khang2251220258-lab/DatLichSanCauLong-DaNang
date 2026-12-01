[CmdletBinding()]
param([string]$Approval='')
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$securePassword=$null;$bstr=[IntPtr]::Zero;$plain=$null;$url=$null
try{
  if($Approval -cne 'I_APPROVE_CREATE_EMPTY_MIGRATION_3_REFERENCE'){throw 'REFERENCE_M3_APPROVAL_REQUIRED'}
  foreach($name in @('REFERENCE_M3_PROJECT_REF','REFERENCE_M3_EXPECTED_HOST','REFERENCE_M3_EXPECTED_DATABASE',
    'REFERENCE_M3_EXPECTED_USER','REFERENCE_M3_TARGET_FINGERPRINT','REFERENCE_M3_CA_PATH',
    'REFERENCE_M3_REPOSITORY_COMMIT','REFERENCE_M3_OUTPUT_PATH','REFERENCE_M3_SOURCE_PROVENANCE_PATH',
    'REFERENCE_M3_SOURCE_PROVENANCE_SHA256','REFERENCE_M3_PREFLIGHT_PATH','REFERENCE_M3_PREFLIGHT_SHA256')){
    if([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name,'Process'))){throw "REFERENCE_M3_CONFIG_MISSING:$name"}
  }
  if($env:REFERENCE_M3_PROJECT_REF -in @('bbjziuzimhvqqxzmsenq','pqdqhfohvoqgwhtznjdw')){throw 'FORBIDDEN_PROJECT_REJECTED'}
  if($env:REFERENCE_M3_EXPECTED_DATABASE -eq 'booking_v3_demo'){throw 'LOCAL_DEMO_REJECTED'}
  if($env:REFERENCE_M3_EXPECTED_HOST -cne "db.$($env:REFERENCE_M3_PROJECT_REF).supabase.co"){throw 'DIRECT_HOST_REQUIRED'}
  $securePassword=Read-Host 'Empty reference migration-role password' -AsSecureString
  $bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $escaped=[Uri]::EscapeDataString($plain)
  $url="postgresql://$($env:REFERENCE_M3_EXPECTED_USER):$escaped@$($env:REFERENCE_M3_EXPECTED_HOST):5432/$($env:REFERENCE_M3_EXPECTED_DATABASE)"
  $env:REFERENCE_M3_DATABASE_URL=$url
  $env:REFERENCE_M3_PURPOSE='EMPTY_MIGRATION_3_REFERENCE_ONLY'
  $env:REFERENCE_M3_ONE_SHOT_APPROVAL=$Approval
  Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
  npm.cmd run generate:migration-3:baseline
  if($LASTEXITCODE -ne 0){throw "REFERENCE_M3_GENERATION_BLOCKED:$LASTEXITCODE"}
}finally{
  foreach($name in @('REFERENCE_M3_DATABASE_URL','REFERENCE_M3_PURPOSE','REFERENCE_M3_ONE_SHOT_APPROVAL','DATABASE_URL','DIRECT_URL')){Remove-Item "Env:$name" -ErrorAction SilentlyContinue}
  $url=$null;$plain=$null;$escaped=$null
  if($bstr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)}
  if($null -ne $securePassword){$securePassword.Dispose()}
}

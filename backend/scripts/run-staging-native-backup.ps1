[CmdletBinding()]
param([string]$Approval='')

Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$securePassword=$null
$bstr=[IntPtr]::Zero
$plain=$null
$url=$null

try {
  if($Approval -cne 'I_APPROVE_ONE_STAGING_PRE_MIGRATION_BACKUP'){
    throw 'STAGING_BACKUP_APPROVAL_REQUIRED'
  }
  foreach($name in @(
    'STAGING_BACKUP_PROJECT_REF','STAGING_BACKUP_EXPECTED_HOST','STAGING_BACKUP_EXPECTED_DATABASE',
    'STAGING_BACKUP_EXPECTED_USER','STAGING_BACKUP_TARGET_FINGERPRINT','STAGING_BACKUP_CA_PATH',
    'STAGING_BACKUP_ARCHIVE_PATH','STAGING_BACKUP_TOC_PATH','STAGING_BACKUP_METADATA_PATH',
    'STAGING_BACKUP_EVIDENCE_PATH','STAGING_BACKUP_PG_DUMP_PATH','STAGING_BACKUP_PG_RESTORE_PATH'
  )){
    if([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name,'Process'))){
      throw "STAGING_BACKUP_CONFIG_MISSING:$name"
    }
  }
  if($env:STAGING_BACKUP_PROJECT_REF -ne 'pqdqhfohvoqgwhtznjdw'){throw 'STAGING_BACKUP_TARGET_REJECTED'}
  if($env:STAGING_BACKUP_EXPECTED_USER -ne 'staging_backup'){throw 'STAGING_BACKUP_TARGET_REJECTED'}
  if($env:STAGING_BACKUP_ENCRYPTED_STORAGE_VERIFIED -cne 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'){
    throw 'STAGING_BACKUP_ENCRYPTED_STORAGE_REQUIRED'
  }
  $securePassword=Read-Host 'Dedicated staging backup role password' -AsSecureString
  $bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $escaped=[Uri]::EscapeDataString($plain)
  $url="postgresql://staging_backup:$escaped@$($env:STAGING_BACKUP_EXPECTED_HOST):5432/$($env:STAGING_BACKUP_EXPECTED_DATABASE)"
  $env:STAGING_BACKUP_DATABASE_URL=$url
  $env:STAGING_BACKUP_APPROVAL=$Approval
  $env:STAGING_BACKUP_PURPOSE='STAGING_3_TO_7_PRE_MIGRATION_BACKUP_ONLY'
  $env:PGPASSWORD=$plain
  Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
  node scripts/run-staging-native-backup.js
  if($LASTEXITCODE -ne 0){throw "STAGING_BACKUP_PROCESS_BLOCKED:$LASTEXITCODE"}
} finally {
  foreach($name in @('DATABASE_URL','DIRECT_URL','STAGING_BACKUP_DATABASE_URL','STAGING_BACKUP_APPROVAL',
    'STAGING_BACKUP_PURPOSE','PGPASSWORD')){Remove-Item "Env:$name" -ErrorAction SilentlyContinue}
  $url=$null;$plain=$null;$escaped=$null
  if($bstr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)}
  if($null -ne $securePassword){$securePassword.Dispose()}
}

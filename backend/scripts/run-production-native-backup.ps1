[CmdletBinding()]
param([string]$Approval='')
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$securePassword=$null;$bstr=[IntPtr]::Zero;$plain=$null;$tocPath=$null
try{
  if($Approval -cne 'I_APPROVE_ONE_PRODUCTION_NATIVE_BACKUP'){throw 'PRODUCTION_BACKUP_APPROVAL_REQUIRED'}
  foreach($name in @('PRODUCTION_BACKUP_PROJECT_REF','PRODUCTION_BACKUP_HOST','PRODUCTION_BACKUP_DATABASE',
    'PRODUCTION_BACKUP_USER','PRODUCTION_BACKUP_FINGERPRINT','PRODUCTION_BACKUP_CA_PATH','PRODUCTION_BACKUP_OUTPUT_PATH',
    'PRODUCTION_BACKUP_EVIDENCE_PATH','PRODUCTION_BACKUP_PG_DUMP_PATH','PRODUCTION_BACKUP_PG_RESTORE_PATH')){
    if([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name,'Process'))){throw "PRODUCTION_BACKUP_CONFIG_MISSING:$name"}
  }
  if($env:PRODUCTION_BACKUP_ENCRYPTED_STORAGE_VERIFIED -cne 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE'){throw 'ENCRYPTED_STORAGE_NOT_VERIFIED'}
  if(Test-Path -LiteralPath $env:PRODUCTION_BACKUP_OUTPUT_PATH){throw 'PRODUCTION_BACKUP_OUTPUT_EXISTS'}
  if(Test-Path -LiteralPath $env:PRODUCTION_BACKUP_EVIDENCE_PATH){throw 'PRODUCTION_BACKUP_EVIDENCE_EXISTS'}
  $env:PRODUCTION_BACKUP_PURPOSE='ONE_PRODUCTION_NATIVE_BACKUP_ONLY'
  Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
  node scripts/validate-production-backup-config.js
  if($LASTEXITCODE -ne 0){throw "PRODUCTION_BACKUP_CONFIG_BLOCKED:$LASTEXITCODE"}
  $securePassword=Read-Host 'Supabase postgres backup password' -AsSecureString
  $bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $env:PGPASSWORD=$plain;$env:PGSSLMODE='verify-full';$env:PGSSLROOTCERT=$env:PRODUCTION_BACKUP_CA_PATH
  & $env:PRODUCTION_BACKUP_PG_DUMP_PATH --host=$env:PRODUCTION_BACKUP_HOST --port=5432 --username=$env:PRODUCTION_BACKUP_USER `
    --dbname=$env:PRODUCTION_BACKUP_DATABASE --format=custom --schema=public --no-owner --no-privileges --file=$env:PRODUCTION_BACKUP_OUTPUT_PATH
  if($LASTEXITCODE -ne 0){throw "PG_DUMP_BLOCKED:$LASTEXITCODE"}
  $tocPath="$($env:PRODUCTION_BACKUP_EVIDENCE_PATH).toc.tmp"
  & $env:PRODUCTION_BACKUP_PG_RESTORE_PATH --list $env:PRODUCTION_BACKUP_OUTPUT_PATH | Set-Content -LiteralPath $tocPath -Encoding utf8 -NoNewline
  if($LASTEXITCODE -ne 0){throw "PG_RESTORE_LIST_BLOCKED:$LASTEXITCODE"}
  $dumpVersion=& $env:PRODUCTION_BACKUP_PG_DUMP_PATH --version
  $restoreVersion=& $env:PRODUCTION_BACKUP_PG_RESTORE_PATH --version
  $evidence=[ordered]@{version=1;status='PASS';project_ref=$env:PRODUCTION_BACKUP_PROJECT_REF;host=$env:PRODUCTION_BACKUP_HOST;
    database=$env:PRODUCTION_BACKUP_DATABASE;application_schema_only=$true;encrypted_storage_verified=$true;custom_format=$true;pg_restore_list_verified=$true;
    pg_dump_version="$dumpVersion";pg_restore_version="$restoreVersion";backup_sha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $env:PRODUCTION_BACKUP_OUTPUT_PATH).Hash.ToLowerInvariant();
    toc_sha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $tocPath).Hash.ToLowerInvariant();created_at=[DateTime]::UtcNow.ToString('o');
    restore_rehearsal_verified=$false;database_writes='NONE'}
  $json=$evidence|ConvertTo-Json -Depth 5 -Compress
  $stream=[IO.File]::Open($env:PRODUCTION_BACKUP_EVIDENCE_PATH,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try{$bytes=[Text.Encoding]::UTF8.GetBytes($json);$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
  'PRODUCTION NATIVE BACKUP: PREPARED; RESTORE REHEARSAL NOT VERIFIED'
}finally{
  foreach($name in @('PGPASSWORD','PGSSLMODE','PGSSLROOTCERT','PRODUCTION_BACKUP_PURPOSE','DATABASE_URL','DIRECT_URL')){Remove-Item "Env:$name" -ErrorAction SilentlyContinue}
  if($tocPath -and (Test-Path -LiteralPath $tocPath)){Remove-Item -LiteralPath $tocPath -Force -ErrorAction SilentlyContinue}
  $plain=$null
  if($bstr -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)}
  if($null -ne $securePassword){$securePassword.Dispose()}
}

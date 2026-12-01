[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [DateTimeOffset]$WritesPausedAt,
    [Parameter(Mandatory=$true)]
    [ValidateSet('I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE')]
    [string]$VaultVerification,
    [Parameter(Mandatory=$true)]
    [ValidateSet('I_APPROVE_ONE_PRODUCTION_NATIVE_BACKUP')]
    [string]$Approval,
    [switch]$Phase16M13
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$startedAt = [DateTimeOffset]::UtcNow
if ($WritesPausedAt -gt $startedAt) { throw 'PHASE15_WRITE_PAUSE_NOT_STARTED' }
$vault = 'C:\path\to\local-backups\phase14-sancaulong'
if ((Get-Item -LiteralPath $vault).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'PHASE15_VAULT_REPARSE_POINT'
}
$prefix = if ($Phase16M13) { 'sancaulong-phase16-m13-' } else { 'sancaulong-phase15-' }
$base = Join-Path $vault ($prefix + $startedAt.ToString('yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N'))
$project = 'bbjziuzimhvqqxzmsenq'
$targetHost = "db.$project.supabase.co"
$actorFingerprint = node --input-type=module -e "import {createHash} from 'node:crypto';console.log(createHash('sha256').update('$project|$targetHost|5432|postgres|postgres').digest('hex'))"
if ($LASTEXITCODE -ne 0 -or $actorFingerprint -cnotmatch '^[a-f0-9]{64}$') { throw 'PHASE15_FINGERPRINT_FAILED' }
$backupEnv = @{
    PRODUCTION_BACKUP_PROJECT_REF = $project
    PRODUCTION_BACKUP_HOST = $targetHost
    PRODUCTION_BACKUP_DATABASE = 'postgres'
    PRODUCTION_BACKUP_USER = 'postgres'
    PRODUCTION_BACKUP_FINGERPRINT = $actorFingerprint
    PRODUCTION_BACKUP_CA_PATH = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\certs\supabase-ca.crt')).Path
    PRODUCTION_BACKUP_OUTPUT_PATH = "$base.dump"
    PRODUCTION_BACKUP_EVIDENCE_PATH = "$base.evidence.json"
    PRODUCTION_BACKUP_PG_DUMP_PATH = 'C:\Program Files\PostgreSQL\17\bin\pg_dump.exe'
    PRODUCTION_BACKUP_PG_RESTORE_PATH = 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe'
    PRODUCTION_BACKUP_ENCRYPTED_STORAGE_VERIFIED = $VaultVerification
}

$saved = @{}
$pgInputs = @(Get-ChildItem Env: | Where-Object Name -match '^PG[A-Z_]+$' | Select-Object -ExpandProperty Name)
foreach ($name in (@($backupEnv.Keys) + $pgInputs + @('DATABASE_URL','DIRECT_URL','PRODUCTION_BACKUP_PURPOSE'))) {
    $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
Push-Location
try {
    foreach ($name in $pgInputs) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
    foreach ($name in $backupEnv.Keys) { [Environment]::SetEnvironmentVariable($name, [string]$backupEnv[$name], 'Process') }
    & (Join-Path $PSScriptRoot 'run-production-native-backup.ps1') -Approval $Approval
    $evidencePath = $backupEnv.PRODUCTION_BACKUP_EVIDENCE_PATH
    $evidence = Get-Content -LiteralPath $evidencePath -Raw | ConvertFrom-Json
    $archiveHash = (Get-FileHash -LiteralPath $backupEnv.PRODUCTION_BACKUP_OUTPUT_PATH -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($evidence.status -ne 'PASS' -or $evidence.project_ref -ne $project -or $evidence.backup_sha256 -cne $archiveHash -or
        [DateTimeOffset]$evidence.created_at -lt $startedAt) { throw 'PHASE15_BACKUP_EVIDENCE_MISMATCH' }
    [pscustomobject]@{
        status = 'RESTORE_VERIFICATION_REQUIRED'
        writePauseUtc = $WritesPausedAt.UtcDateTime.ToString('o')
        backupCommandStartedUtc = $startedAt.UtcDateTime.ToString('o')
        evidencePath = $evidencePath
        archiveSha256 = $archiveHash
        tocSha256 = $evidence.toc_sha256
        approvedForHosted = $false
    } | ConvertTo-Json -Compress
} finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    Pop-Location
}

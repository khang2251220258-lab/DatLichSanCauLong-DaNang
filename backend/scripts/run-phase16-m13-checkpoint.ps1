[CmdletBinding(DefaultParameterSetName='Backup')]
param(
    [Parameter(Mandatory=$true)][DateTimeOffset]$WritesPausedAt,
    [Parameter(Mandatory=$true)][ValidateSet('I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE')][string]$VaultVerification,
    [Parameter(Mandatory=$true,ParameterSetName='Backup')]
    [ValidateSet('I_APPROVE_ONE_PRODUCTION_NATIVE_BACKUP')][string]$Approval,
    [Parameter(Mandatory=$true,ParameterSetName='Verify')][string]$CheckpointPath,
    [ValidateRange(49152,65535)][int]$Port = 55436
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($WritesPausedAt -gt [DateTimeOffset]::UtcNow) { throw 'PHASE16_M13_WRITE_PAUSE_NOT_STARTED' }
$vault = 'C:\path\to\local-backups\phase14-sancaulong'
foreach ($directory in @('C:\path\to\local-backups', $vault, 'E:\BOOKING_REHEARSAL')) {
    if ((Get-Item -LiteralPath $directory).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'PHASE16_M13_REPARSE_POINT'
    }
}
$psql = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$plan = Join-Path $PSScriptRoot '..\..\docs\plans'
$target = "host=db.bbjziuzimhvqqxzmsenq.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full sslrootcert='C:/path/to/project/prod-ca-2021 (2).crt' connect_timeout=12"

function Read-HostedFingerprint {
    $saved = @{}
    try {
        foreach ($variable in @(Get-ChildItem Env: | Where-Object Name -match '^PG[A-Z_]+$')) {
            $saved[$variable.Name] = $variable.Value
            Remove-Item -LiteralPath "Env:$($variable.Name)"
        }
        $rows = @(& $psql -X -W -qAt -v ON_ERROR_STOP=1 -d $target -f (Join-Path $plan 'phase16-m13-recovery-fingerprint.sql'))
        if ($LASTEXITCODE -ne 0) { throw 'PHASE16_M13_HOSTED_FINGERPRINT_BLOCKED' }
        $report = @($rows | ForEach-Object { $_ | ConvertFrom-Json })
        $tables = @($report | Where-Object kind -CEQ 'table')
        $sequences = @($report | Where-Object kind -CEQ 'sequence')
        if ($tables.Count -ne 28 -or $sequences.Count -eq 0 -or
            @($report | Where-Object sha256 -CNotMatch '^[a-f0-9]{64}$').Count -ne 0 -or
            @($tables | Where-Object { $_.relation -ceq '_prisma_migrations' -and $_.count -eq 13 }).Count -ne 1) {
            throw 'PHASE16_M13_FINGERPRINT_SCOPE_REJECTED'
        }
        return $rows
    } finally {
        foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    }
}

if ($PSCmdlet.ParameterSetName -eq 'Verify') {
    $file = Get-Item -LiteralPath $CheckpointPath
    if ($file.DirectoryName -ine $vault -or $file.Name -cnotmatch '^sancaulong-phase16-m13-.*\.checkpoint\.json$' -or
        ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'PHASE16_M13_CHECKPOINT_PATH_REJECTED' }
    $archive = $file.FullName -replace '\.checkpoint\.json$', '.dump'
    $checkpoint = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    if ($checkpoint.status -cne 'M13_CHECKPOINT_VERIFIED' -or $checkpoint.projectRef -cne 'bbjziuzimhvqqxzmsenq' -or
        $checkpoint.preflight.ledger_exact -ne $true -or $checkpoint.preflight.status -cne 'PASS' -or
        [DateTimeOffset]$checkpoint.backupStartedUtc -lt $WritesPausedAt -or
        ((Get-Item -LiteralPath $archive).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $checkpoint.archiveSha256) {
        throw 'PHASE16_M13_CHECKPOINT_REJECTED'
    }
    $current = @(Read-HostedFingerprint)
    if (($current -join [char]10) -cne ($checkpoint.fingerprint -join [char]10)) { throw 'PHASE16_M13_HOSTED_DRIFT' }
    [pscustomobject]@{status='M13_CHECKPOINT_VERIFIED'; archiveSha256=$checkpoint.archiveSha256
        checkpointPath=$file.FullName; checkpointSha256=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        approvedForHosted=$false} | ConvertTo-Json -Compress
    return
}

$backupOutput = @(& (Join-Path $PSScriptRoot 'run-phase15-maintenance-backup.ps1') -Phase16M13 `
    -WritesPausedAt $WritesPausedAt -VaultVerification $VaultVerification -Approval $Approval)
$backup = $backupOutput[-1] | ConvertFrom-Json
if ($backup.status -cne 'RESTORE_VERIFICATION_REQUIRED') { throw 'PHASE16_M13_BACKUP_REPORT_REJECTED' }
$restoreOutput = @(& (Join-Path $PSScriptRoot 'run-phase14-isolated.ps1') -Port $Port -Phase16M13Evidence $backup.evidencePath)
$restore = $restoreOutput[-1] | ConvertFrom-Json
if ($restore.status -cne 'PASS' -or $restore.archiveSha256 -cne $backup.archiveSha256 -or
    $restore.tocSha256 -cne $backup.tocSha256) { throw 'PHASE16_M13_RESTORE_REPORT_REJECTED' }
$current = @(Read-HostedFingerprint)
if (($current -join [char]10) -cne ($restore.fingerprint -join [char]10)) { throw 'PHASE16_M13_HOSTED_DRIFT' }

$checkpointPath = $backup.evidencePath -replace '\.evidence\.json$', '.checkpoint.json'
$checkpoint = [ordered]@{status='M13_CHECKPOINT_VERIFIED'; projectRef='bbjziuzimhvqqxzmsenq'
    writePauseUtc=$backup.writePauseUtc; backupStartedUtc=$backup.backupCommandStartedUtc
    archiveSha256=$backup.archiveSha256; tocSha256=$backup.tocSha256; preflight=$restore.preflight
    fingerprint=$current; approvedForHosted=$false}
$stream = [IO.File]::Open($checkpointPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($checkpoint | ConvertTo-Json -Depth 6 -Compress))
    $stream.Write($bytes,0,$bytes.Length)
    $stream.Flush($true)
} finally { $stream.Dispose() }
[pscustomobject]@{status=$checkpoint.status; archiveSha256=$checkpoint.archiveSha256
    checkpointPath=$checkpointPath; checkpointSha256=(Get-FileHash -LiteralPath $checkpointPath -Algorithm SHA256).Hash.ToLowerInvariant()
    approvedForHosted=$false} | ConvertTo-Json -Compress

[CmdletBinding()]
param([Parameter(Mandatory)][string]$Approval,[switch]$ConstraintsOnly,[switch]$CorrectedArtifact,[switch]$PrivilegeCoverage,[switch]$FinalBackupArtifact)

Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if ($Approval -cne 'I_APPROVE_PHASE11C3_STAGING_READ_ONLY_DIAGNOSTIC') {
    throw 'DIAGNOSTIC_APPROVAL_REQUIRED'
}
if (@($ConstraintsOnly,$CorrectedArtifact,$PrivilegeCoverage,$FinalBackupArtifact).Where({ $_.IsPresent }).Count -gt 1) {
    throw 'DIAGNOSTIC_MODE_CONFLICT'
}
$secret=$null
$ptr=[IntPtr]::Zero
try {
    $secret=Read-Host 'Staging backup role password (raw)' -AsSecureString
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $encoded=[Uri]::EscapeDataString([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))
    $env:STAGING_BACKUP_DATABASE_URL="postgresql://staging_backup:$encoded@db.pqdqhfohvoqgwhtznjdw.supabase.co:5432/postgres"
    $env:STAGING_BACKUP_PURPOSE='STAGING_3_TO_7_PRE_MIGRATION_BACKUP_ONLY'
    # Required by the original configuration validator; this diagnostic cannot spawn backup tools.
    $env:STAGING_BACKUP_APPROVAL='I_APPROVE_ONE_STAGING_PRE_MIGRATION_BACKUP'
    $env:PHASE11C3_DIAGNOSTIC_APPROVAL=$Approval
    $diagnosticArguments=@()
    if ($ConstraintsOnly) { $diagnosticArguments += '--constraints-only' }
    if ($CorrectedArtifact) { $diagnosticArguments += '--corrected-artifact' }
    if ($PrivilegeCoverage) { $diagnosticArguments += '--privilege-coverage' }
    if ($FinalBackupArtifact) { $diagnosticArguments += '--final-backup-artifact' }
    node (Join-Path $PSScriptRoot 'diagnose-phase11c3-backup.js') @diagnosticArguments
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    foreach ($name in 'STAGING_BACKUP_DATABASE_URL','STAGING_BACKUP_PURPOSE','STAGING_BACKUP_APPROVAL','PHASE11C3_DIAGNOSTIC_APPROVAL') {
        Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    }
    $encoded=$null
    if ($ptr -ne [IntPtr]::Zero) {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
    if ($null -ne $secret) {$secret.Dispose()}
}

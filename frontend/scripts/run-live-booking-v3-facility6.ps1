param(
    [Parameter(Mandatory = $true)]
    [string]$Approval,
    [Parameter(Mandatory = $true)]
    [string]$SimulatedDepositDeclaration,
    [string]$BackupPath = 'E:\BOOKING Backups\booking_v3_demo_20261110T024815Z_cdfbb8e478f046a5b25e2513ea7c5a2a.dump',
    [string]$ExpectedBackupSha256 = '7fef2816fb23ecdd96bf78284449b109315f1c4f2fc0581dc02b7f38254779e0'
)

$ErrorActionPreference = 'Stop'
if ($Approval -cne 'I_APPROVE_ONE_FACILITY_6_BOOKING_V3_RUN') { throw 'FACILITY6_LIVE_APPROVAL_MISSING' }
if ($SimulatedDepositDeclaration -cne 'I_DECLARE_FACILITY6_DEPOSIT_IS_SIMULATED_FOR_DEMO') { throw 'FACILITY6_SIMULATED_DEPOSIT_DECLARATION_MISSING' }
if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) { throw 'FACILITY6_BACKUP_MISSING' }
$actualBackupSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $BackupPath).Hash.ToLowerInvariant()
if ($actualBackupSha256 -cne $ExpectedBackupSha256.ToLowerInvariant()) { throw 'FACILITY6_BACKUP_HASH_MISMATCH' }

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$backendRoot = Join-Path $repoRoot 'backend'
$frontendRoot = Join-Path $repoRoot 'frontend'
$securePassword = $null
$passwordBstr = [IntPtr]::Zero
$plainPassword = $null
$encodedPassword = $null
try {
    try {
        $securePassword = Read-Host 'booking_v3_demo_runner password for fresh read-only readiness' -AsSecureString
        $passwordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
        $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordBstr)
        $encodedPassword = [Uri]::EscapeDataString($plainPassword)
        $env:NODE_ENV = 'development'
        $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:${encodedPassword}@127.0.0.1:5432/booking_v3_demo"
        $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
        $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
        Push-Location $backendRoot
        try {
            npm.cmd run verify:booking-v3:demo-booking3
            if ($LASTEXITCODE -ne 0) { throw "FACILITY6_READINESS_BLOCKED_EXIT_$LASTEXITCODE" }
        } finally { Pop-Location }
    } finally {
        @('NODE_ENV','BOOKING_V3_DEMO_DATABASE_URL','BOOKING_V3_DEMO_EXPECTED_DATABASE_OID','BOOKING_V3_DEMO_TARGET_FINGERPRINT') |
          ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
        $plainPassword = $encodedPassword = $null
        if ($passwordBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr); $passwordBstr = [IntPtr]::Zero }
        if ($securePassword) { $securePassword.Dispose(); $securePassword = $null }
    }

    $env:BOOKING_V3_FACILITY6_LIVE_APPROVAL = $Approval
    $env:BOOKING_V3_FACILITY6_WRITE_CONFIRMATION = 'CREATE_AND_CONFIRM_ONE_FACILITY_6_BOOKING_VIA_UI'
    $env:BOOKING_V3_FACILITY6_SIMULATED_DEPOSIT_DECLARATION = $SimulatedDepositDeclaration
    $env:BOOKING_V3_FACILITY6_BACKUP_SHA256 = $actualBackupSha256
    Push-Location $frontendRoot
    try {
        node scripts/run-live-booking-v3-facility6.js
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally { Pop-Location }
} finally {
    @('NODE_ENV','BOOKING_V3_DEMO_DATABASE_URL','BOOKING_V3_DEMO_EXPECTED_DATABASE_OID','BOOKING_V3_DEMO_TARGET_FINGERPRINT',
      'BOOKING_V3_FACILITY6_LIVE_APPROVAL','BOOKING_V3_FACILITY6_WRITE_CONFIRMATION','BOOKING_V3_FACILITY6_SIMULATED_DEPOSIT_DECLARATION',
      'BOOKING_V3_FACILITY6_BACKUP_SHA256') |
      ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    $plainPassword = $encodedPassword = $actualBackupSha256 = $null
    if ($passwordBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr) }
    if ($securePassword) { $securePassword.Dispose() }
}

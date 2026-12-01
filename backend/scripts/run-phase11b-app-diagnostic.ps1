[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Approval,
    [string]$PrepareApproval,
    [string]$IntegrationApproval
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($Approval -cne 'I_APPROVE_PHASE11B_CHECK_APP_CLEAN' -or
    ($PrepareApproval -and $PrepareApproval -cne 'I_APPROVE_PHASE11B_APP_PREPARE') -or
    ($IntegrationApproval -and $IntegrationApproval -cne 'I_APPROVE_PHASE11B_APP_RUN')) {
    throw 'PHASE11B_APP_DIAGNOSTIC_APPROVAL_REQUIRED'
}
if ($env:PHASE11B_ENCRYPTED_STORAGE_VERIFIED -cne 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE') {
    throw 'PHASE11B_ENCRYPTED_STORAGE_REQUIRED'
}
$parent = Get-Item -LiteralPath 'E:\BOOKING_REHEARSAL'
for ($item = $parent; $null -ne $item; $item = $item.Parent) {
    if ($item -isnot [IO.DirectoryInfo] -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'PHASE11B_APP_EVIDENCE_PATH_INVALID'
    }
}
$out = Join-Path $parent.FullName ('phase11b-app-diagnostic-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $out | Out-Null
Write-Host "Application evidence: $out"

$env:PHASE11B_RUN_ID = '6f58d016-f790-4786-84b3-ba6147523e70'
$env:PHASE11B_CLUSTER_ROOT = Join-Path $parent.FullName 'phase11b-6f58d016-f790-4786-84b3-ba6147523e70'
$env:PHASE11B_BUNDLE_DIRECTORY = 'C:\path\to\local-backups\phase11b'
$env:PHASE11B_EVIDENCE_SHA256 = '256be77efe6fad1aa356d4a0c6d2fa34142b492c17b95e96d1ce24e770160cac'
$env:PHASE11B_METADATA_SHA256 = '5368fbca9c8b08de8b26036bd6ffee19014d61720554c89968e8e44a88b3987c'
$env:PHASE11B_REFERENCE_EVIDENCE = Join-Path $parent.FullName 'phase11b-evidence-49dfc610-e093-4fce-aea9-bb1c863580f1\reference.json'
$env:PHASE11B_MANIFEST = Join-Path $parent.FullName 'phase11b-target-evidence-984bcb80-2744-4a7d-9161-530b2edb73a7\successor.approved.json'
$env:PHASE11B_MANIFEST_SHA256 = '2d13ad59e05f0a36920be201e24d9820827ce773a69d0204aee4c981d3918743'
$baseline = '1f1e975671e10f29985ea6b0a0c658b67a948a39fed15dbf8a9fa6792d6ee82a'

function Invoke-RecordedStage([string]$Name,[string]$Runner,[string]$Stage,[string]$Token) {
    $env:PHASE11B_APPROVAL = $Token
    $report = $null
    $code = 1
    try {
        $lines = & node (Join-Path $PSScriptRoot $Runner) $Stage 2>$null
        $code = $LASTEXITCODE
        $report = ($lines -join "`n") | ConvertFrom-Json
        if ($null -eq $report -or !$report.PSObject.Properties['stage'] -or !$report.PSObject.Properties['status'] -or
            $report.stage -cne $Stage -or $report.status -cnotin @('PASS','FAIL')) { $report = $null }
    } catch { $report = $null }
    if (!$report) {
        $report = @{stage=$Stage; status='FAIL'; phase='process';category='PHASE11B_PROCESS_REPORT_UNAVAILABLE';rollback='UNKNOWN'}
        if ($code -eq 0) { $code = 1 }
    }
    $record = @{exitCode=$code; report=$report}
    $json = ConvertTo-Json -InputObject $record -Depth 20
    Set-Content -LiteralPath (Join-Path $out "$Name.json") -Value $json -Encoding UTF8
    Write-Host $json
    return $record
}

function Assert-Clean($Result) {
    if ($Result.exitCode -ne 0 -or $Result.report.status -cne 'PASS' -or
        $Result.report.checkpoint -cne $baseline -or $Result.report.rollback -cne 'PASS') {
        throw 'PHASE11B_TARGET_CLEAN_CHECKPOINT_NOT_VERIFIED'
    }
}

$secret = $null
$ptr = [IntPtr]::Zero
try {
    $secret = Read-Host 'Existing phase11b_local target password' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE11B_LOCAL_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $before = Invoke-RecordedStage 'check-before' 'run-phase11b-local.js' 'check-app-clean' $Approval
    Assert-Clean $before
    if ($PrepareApproval) {
        $prepare = Invoke-RecordedStage 'prepare' 'run-phase11b-app.js' 'prepare' $PrepareApproval
        if ($prepare.exitCode -ne 0 -or $prepare.report.status -cne 'PASS') {
            throw 'PHASE11B_APPLICATION_PREPARE_FAILED'
        }
    }
    if ($IntegrationApproval) {
        $run = Invoke-RecordedStage 'run' 'run-phase11b-app.js' 'run' $IntegrationApproval
        $after = Invoke-RecordedStage 'check-after' 'run-phase11b-local.js' 'check-app-clean' $Approval
        Assert-Clean $after
        if ($run.exitCode -ne 0 -or $run.report.status -cne 'PASS') { throw 'PHASE11B_APPLICATION_INTEGRATION_FAILED' }
    }
} finally {
    foreach ($key in 'LOCAL_PASSWORD','APPROVAL','RUN_ID','CLUSTER_ROOT','BUNDLE_DIRECTORY','EVIDENCE_SHA256',
        'METADATA_SHA256','REFERENCE_EVIDENCE','MANIFEST','MANIFEST_SHA256') {
        Remove-Item -LiteralPath ('Env:PHASE11B_' + $key) -ErrorAction SilentlyContinue
    }
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ($null -ne $secret) { $secret.Dispose() }
}

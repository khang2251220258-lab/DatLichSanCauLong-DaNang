[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ManifestApproval,
    [Parameter(Mandatory)][string]$ReferenceStopApproval,
    [Parameter(Mandatory)][string]$TargetStartApproval,
    [Parameter(Mandatory)][string[]]$StageApprovals,
    [Parameter(Mandatory)][string[]]$FixtureApprovals
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$expected = @(0..9 | ForEach-Object { "I_APPROVE_PHASE11B_MIGRATE_$_" })
if ($ManifestApproval -cne 'I_APPROVE_PHASE11B_SUCCESSOR_MANIFEST_11F3' -or
    $ReferenceStopApproval -cne 'I_APPROVE_PHASE11B_STOP' -or $TargetStartApproval -cne 'I_APPROVE_PHASE11B_START' -or
    ($StageApprovals -join '|') -cne ($expected -join '|') -or
    ($FixtureApprovals -join '|') -cne 'I_APPROVE_PHASE11B_TARGET_FIXTURE_6|I_APPROVE_PHASE11B_TARGET_FIXTURE_9') {
    throw 'PHASE11B_TARGET_APPROVALS_REQUIRED'
}
if ($env:PHASE11B_ENCRYPTED_STORAGE_VERIFIED -cne 'I_VERIFIED_OPERATOR_CONTROLLED_ENCRYPTED_STORAGE') {
    throw 'PHASE11B_ENCRYPTED_STORAGE_REQUIRED'
}
$parent = Get-Item -LiteralPath 'E:\BOOKING_REHEARSAL'
for ($item = $parent; $null -ne $item; $item = $item.Parent) {
    if ($item -isnot [IO.DirectoryInfo] -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'PHASE11B_TARGET_EVIDENCE_DIRECTORY_INVALID'
    }
}
$referenceId = 'e211c6e1-cf2f-4a9f-ba0a-7e3f150debca'
$targetId = '6f58d016-f790-4786-84b3-ba6147523e70'
$baseline = '5b163ec3855eb180ccdd4e2dfd33cb5e7cf16cec274f6522e9bdd09253d1db07'
$referenceRoot = Join-Path $parent.FullName ("phase11b-" + $referenceId)
$targetRoot = Join-Path $parent.FullName ("phase11b-" + $targetId)
$source = Join-Path $parent.FullName 'phase11b-evidence-49dfc610-e093-4fce-aea9-bb1c863580f1'
$reference = Join-Path $source 'reference.json'
$draft = Join-Path $source 'successor.draft.json'
if ((Get-FileHash -LiteralPath $reference).Hash -ine '2b573b8c034c6c16ea9ab31753c97cc4f61bb86453386d04d16506e583661806' -or
    (Get-FileHash -LiteralPath $draft).Hash -ine '3a451cd526b33a9293923339c7302322a6df0da938026de80bccc5f380c57ec6') {
    throw 'PHASE11B_REVIEWED_EVIDENCE_HASH_MISMATCH'
}
$draftText = [IO.File]::ReadAllText($draft)
$approvalMark = [regex]'(?m)^([ \t]*"approved":[ \t]*)false(,\r?$)'
if ($approvalMark.Matches($draftText).Count -ne 1) { throw 'PHASE11B_DRAFT_APPROVAL_MARKER_INVALID' }
$manifest = $draftText | ConvertFrom-Json
if ($manifest.approved -ne $false -or $manifest.runId -cne $targetId -or $manifest.referenceRunId -cne $referenceId -or
    $manifest.stages.Count -ne 10 -or $manifest.stages[0].before -cne $baseline) {
    throw 'PHASE11B_REVIEWED_MANIFEST_INVALID'
}

$out = Join-Path $parent.FullName ("phase11b-target-evidence-" + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $out | Out-Null
function Save-TargetEvidence([string]$Name, [string]$Value) {
    $start = [Text.Encoding]::UTF8.GetBytes($Value + [Environment]::NewLine)
    $file = [IO.File]::Open((Join-Path $out $Name),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try { $file.Write($start,0,$start.Length); $file.Flush($true) }
    finally { $file.Dispose() }
}
Save-TargetEvidence 'successor.approved.json' ($approvalMark.Replace($draftText,'${1}true${2}'))
$approved = Join-Path $out 'successor.approved.json'
$manifestHash = (Get-FileHash -LiteralPath $approved).Hash.ToLowerInvariant()
Save-TargetEvidence 'manifest.sha256' $manifestHash
Write-Output "Target evidence: $out"
Write-Output "Approved manifest SHA-256: $manifestHash"

$clusterTool = Join-Path $PSScriptRoot 'manage-phase11b-local-cluster.ps1'
$runner = Join-Path $PSScriptRoot 'run-phase11b-local.js'
$env:PHASE11B_RUN_ID = $targetId
$env:PHASE11B_CLUSTER_ROOT = $targetRoot
$env:PHASE11B_BUNDLE_DIRECTORY = 'C:\path\to\local-backups\phase11b'
$env:PHASE11B_EVIDENCE_SHA256 = '256be77efe6fad1aa356d4a0c6d2fa34142b492c17b95e96d1ce24e770160cac'
$env:PHASE11B_METADATA_SHA256 = '5368fbca9c8b08de8b26036bd6ffee19014d61720554c89968e8e44a88b3987c'
$env:PHASE11B_REFERENCE_EVIDENCE = $reference
$env:PHASE11B_MANIFEST = $approved
$env:PHASE11B_MANIFEST_SHA256 = $manifestHash

function Read-TargetResult([string]$Stage) {
    $output = & node $runner $Stage
    if ($LASTEXITCODE -ne 0) { throw "PHASE11B_TARGET_STAGE_FAILED: $Stage" }
    $result = ($output -join "`n") | ConvertFrom-Json
    if ($result.stage -cne $Stage -or $result.status -cne 'PASS') { throw "PHASE11B_TARGET_EVIDENCE_INVALID: $Stage" }
    return $result
}

$secret = $null
$ptr = [IntPtr]::Zero
try {
    $secret = Read-Host 'Password for original phase11b_local target' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE11B_LOCAL_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    & $clusterTool -Stage Stop -ClusterRoot $referenceRoot -RunId $referenceId -Approval $ReferenceStopApproval
    & $clusterTool -Stage Start -ClusterRoot $targetRoot -RunId $targetId -Approval $TargetStartApproval
    $env:PHASE11B_APPROVAL = 'I_APPROVE_PHASE11B_VERIFY'
    $verify = Read-TargetResult 'verify'
    if ($verify.checkpoint -cne $baseline) { throw 'PHASE11B_TARGET_BASELINE_MISMATCH' }
    Save-TargetEvidence 'verify.json' (ConvertTo-Json -InputObject $verify -Depth 10)
    foreach ($index in 0..9) {
        $env:PHASE11B_STAGE_INDEX = [string]$index
        $env:PHASE11B_APPROVAL = $StageApprovals[$index]
        $step = Read-TargetResult 'migrate'
        if ($step.index -ne $index -or $step.checkpoint -cne $manifest.stages[$index].after) {
            throw "PHASE11B_TARGET_STAGE_CHECKPOINT_MISMATCH: $index"
        }
        Save-TargetEvidence ('stage-{0:D2}.json' -f $index) (ConvertTo-Json -InputObject $step -Depth 10)
        if ($index -in 6,9) {
            $env:PHASE11B_FIXTURE_CHECKPOINT = [string]$index
            $env:PHASE11B_APPROVAL = 'I_APPROVE_PHASE11B_CHECK_SERIES'
            $fixture = Read-TargetResult 'check-series'
            if ($fixture.rolled_back -ne $true) { throw "PHASE11B_TARGET_FIXTURE_ROLLBACK_UNVERIFIED: $index" }
            Save-TargetEvidence ('fixture-{0:D2}.json' -f $index) (ConvertTo-Json -InputObject $fixture -Depth 10)
        }
    }
} finally {
    foreach ($key in 'LOCAL_PASSWORD','APPROVAL','STAGE_INDEX','FIXTURE_CHECKPOINT','RUN_ID','CLUSTER_ROOT',
        'BUNDLE_DIRECTORY','EVIDENCE_SHA256','METADATA_SHA256','REFERENCE_EVIDENCE','MANIFEST','MANIFEST_SHA256') {
        Remove-Item -LiteralPath ('Env:PHASE11B_' + $key) -ErrorAction SilentlyContinue
    }
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ($null -ne $secret) { $secret.Dispose() }
}

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$wrapper = Join-Path $PSScriptRoot '..\scripts\run-phase11b-reference.ps1'
$directory = Join-Path ([IO.Path]::GetTempPath()) ('phase11b-evidence-test-' + [guid]::NewGuid())
$stages = @(0..9 | ForEach-Object { "I_APPROVE_PHASE11B_REFERENCE_$_" })
$fixtures = @('I_APPROVE_PHASE11B_REFERENCE_FIXTURE_6','I_APPROVE_PHASE11B_REFERENCE_FIXTURE_9')
$env:PHASE11B_RUN_ID = [guid]::NewGuid().ToString()
$testState = @{failureAt=6; driftAt=-1; calls=0}
$mockNode = {
    $testState.calls++
    $index = [int]$env:PHASE11B_STAGE_INDEX
    $global:LASTEXITCODE = 0
    if ($index -eq $testState.failureAt) {
        $global:LASTEXITCODE = 1
        return '{"stage":"reference","status":"FAIL","category":"PHASE11B_REFERENCE_FIXTURE_SETUP_FAILED","sqlstate":"23503","detail":"private text"}'
    }
    $before = if ($index -eq $testState.driftAt) { 'f' * 64 } else { $env:PHASE11B_REFERENCE_BEFORE }
    @{
        stage='reference'; status='PASS'; index=$index; referenceRunId=$env:PHASE11B_RUN_ID
        before=$before; after=($index.ToString() * 64)
    } | ConvertTo-Json -Compress
}
Set-Item -Path Function:node -Value ($mockNode.GetNewClosure())
function Assert-Throws([string]$Pattern,[scriptblock]$Action) {
    try { & $Action } catch {
        if ($_.Exception.Message -match $Pattern) { return }
        throw
    }
    throw 'Expected failure did not occur'
}
try {
    $partial = Join-Path $directory 'partial'
    $complete = Join-Path $directory 'complete'
    $drift = Join-Path $directory 'drift'
    foreach ($folder in @($partial,$complete,$drift)) { [IO.Directory]::CreateDirectory($folder) | Out-Null }
    Assert-Throws 'stage=6 category=PHASE11B_REFERENCE_FIXTURE_SETUP_FAILED sqlstate=23503' {
        & $wrapper -StageApprovals $stages -FixtureApprovals $fixtures -EvidenceDirectory $partial
    }
    if ($testState.calls -ne 7 -or (Test-Path -LiteralPath (Join-Path $partial 'reference.json'))) { throw 'Batch failed to stop' }
    foreach ($index in 0..5) {
        $saved = Get-Content -LiteralPath (Join-Path $partial ('stage-{0:D2}.json' -f $index)) -Raw | ConvertFrom-Json
        if ($saved.index -ne $index -or $saved.status -cne 'PASS') { throw 'Missing incremental record' }
    }
    $failure = Get-Content -LiteralPath (Join-Path $partial 'stage-06.failure.json') -Raw
    if ($failure -match 'private text' -or ($failure | ConvertFrom-Json).sqlstate -cne '23503') { throw 'Unsafe failure record' }
    Assert-Throws '^PHASE11B_REFERENCE_EVIDENCE_ALREADY_EXISTS$' {
        & $wrapper -StageApprovals $stages -FixtureApprovals $fixtures -EvidenceDirectory $partial
    }
    if ($testState.calls -ne 7) { throw 'Existing evidence was not rejected before execution' }
    Write-Output 'PASS incremental records, sanitized stage 6 failure and existing evidence rejection'

    $testState.failureAt = -1
    $testState.driftAt = 2
    Assert-Throws '^PHASE11B_REFERENCE_EVIDENCE_MISMATCH: 2$' {
        & $wrapper -StageApprovals $stages -FixtureApprovals $fixtures -EvidenceDirectory $drift
    }
    if (!(Test-Path -LiteralPath (Join-Path $drift 'stage-01.json')) -or (Test-Path -LiteralPath (Join-Path $drift 'stage-02.json'))) {
        throw 'Continuity failure did not preserve the accepted prefix'
    }
    Write-Output 'PASS continuity mismatch blocks without discarding the accepted prefix'

    $testState.driftAt = -1
    & $wrapper -StageApprovals $stages -FixtureApprovals $fixtures -EvidenceDirectory $complete
    $records = Get-Content -LiteralPath (Join-Path $complete 'reference.json') -Raw | ConvertFrom-Json
    if ($records.Count -ne 10 -or $records[9].index -ne 9) { throw 'Complete evidence missing' }
    Write-Output 'PASS complete batch emits ten records and aggregate evidence'
} finally {
    Remove-Item Env:PHASE11B_RUN_ID -ErrorAction SilentlyContinue
    foreach ($folder in @($partial,$complete,$drift)) {
        foreach ($file in Get-ChildItem -LiteralPath $folder -File) { [IO.File]::Delete($file.FullName) }
        [IO.Directory]::Delete($folder)
    }
    [IO.Directory]::Delete($directory)
}

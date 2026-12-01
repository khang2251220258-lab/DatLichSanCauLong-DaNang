[CmdletBinding()]
param(
    [Parameter(Mandatory)][string[]]$StageApprovals,
    [Parameter(Mandatory)][string[]]$FixtureApprovals,
    [Parameter(Mandatory)][string]$EvidenceDirectory
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$expectedStages = @(0..9 | ForEach-Object { 'I_APPROVE_PHASE11B_REFERENCE_' + $_ })
if ($StageApprovals.Count -ne 10 -or ($StageApprovals -join '|') -cne ($expectedStages -join '|') -or
    ($FixtureApprovals -join '|') -cne 'I_APPROVE_PHASE11B_REFERENCE_FIXTURE_6|I_APPROVE_PHASE11B_REFERENCE_FIXTURE_9') {
    throw 'PHASE11B_REFERENCE_APPROVALS_REQUIRED'
}
$runner = Join-Path $PSScriptRoot 'run-phase11b-local.js'
$before = '5b163ec3855eb180ccdd4e2dfd33cb5e7cf16cec274f6522e9bdd09253d1db07'
$refId = $env:PHASE11B_RUN_ID
if ($refId -cnotmatch '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' -or
    $refId -ceq '6f58d016-f790-4786-84b3-ba6147523e70') { throw 'PHASE11B_REFERENCE_MUST_BE_INDEPENDENT' }
$directory = Get-Item -LiteralPath $EvidenceDirectory
for ($item = $directory; $null -ne $item; $item = $item.Parent) {
    if ($item -isnot [IO.DirectoryInfo] -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'PHASE11B_REFERENCE_EVIDENCE_DIRECTORY_INVALID'
    }
}
if (@(Get-ChildItem -LiteralPath $directory.FullName -Force).Count -ne 0) {
    throw 'PHASE11B_REFERENCE_EVIDENCE_ALREADY_EXISTS'
}

function Save-ReferenceRecord([string]$Name, $Record) {
    $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $Record -Depth 30) + [Environment]::NewLine)
    $stream = [IO.File]::Open((Join-Path $directory.FullName $Name), [IO.FileMode]::CreateNew,
        [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) }
    finally { $stream.Dispose() }
}

Save-ReferenceRecord 'batch.json' @{referenceRunId=$refId; initialCheckpoint=$before}
try {
    $records = @(foreach ($index in 0..9) {
        $env:PHASE11B_STAGE_INDEX = [string]$index
        $env:PHASE11B_APPROVAL = $StageApprovals[$index]
        $env:PHASE11B_REFERENCE_BEFORE = $before
        $env:PHASE11B_REFERENCE_FIXTURE_APPROVAL = switch ($index) { 6 { $FixtureApprovals[0] } 9 { $FixtureApprovals[1] } }
        $output = & node $runner reference 2>$null
        $exitCode = $LASTEXITCODE
        $record = $null
        try { $record = ($output -join "`n") | ConvertFrom-Json } catch { }
        if ($exitCode -ne 0) {
            $category = 'PHASE11B_REFERENCE_STAGE_FAILED'
            $sqlstate = $null
            if ($record -and $record.PSObject.Properties['category'] -and $record.category -cmatch '^PHASE11B_[A-Z_]+$') {
                $category = $record.category
                if ($record.PSObject.Properties['sqlstate'] -and $record.sqlstate -cmatch '^(0[08A]|2[235]|4[02]|5[3578]|XX)[A-Z0-9]{3}$') {
                    $sqlstate = $record.sqlstate
                }
            }
            Save-ReferenceRecord ('stage-{0:D2}.failure.json' -f $index) @{
                referenceRunId=$refId; index=$index; category=$category; sqlstate=$sqlstate; exitCode=$exitCode
            }
            throw "PHASE11B_REFERENCE_STAGE_FAILED: stage=$index category=$category sqlstate=$sqlstate"
        }
        if (!$record -or @('stage','status','index','before','after','referenceRunId').Where({
            !$record.PSObject.Properties[$_]
        }).Count -ne 0 -or $record.stage -cne 'reference' -or $record.status -cne 'PASS' -or
            $record.index -ne $index -or $record.referenceRunId -cne $refId -or $record.before -cne $before -or
            $record.after -cnotmatch '^[0-9a-f]{64}$') { throw "PHASE11B_REFERENCE_EVIDENCE_MISMATCH: $index" }
        Save-ReferenceRecord ('stage-{0:D2}.json' -f $index) $record
        $before = $record.after
        $record
    })
    Save-ReferenceRecord 'reference.json' $records
} finally {
    foreach ($name in 'PHASE11B_STAGE_INDEX','PHASE11B_APPROVAL','PHASE11B_REFERENCE_BEFORE','PHASE11B_REFERENCE_FIXTURE_APPROVAL') {
        Remove-Item -LiteralPath ('Env:' + $name) -ErrorAction SilentlyContinue
    }
}

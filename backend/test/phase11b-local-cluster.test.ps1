[CmdletBinding()]
param([string]$ApprovedClusterRoot)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1) {
    throw 'Windows PowerShell 5.1 is required for this regression.'
}

$scriptPath = Join-Path $PSScriptRoot '..\scripts\manage-phase11b-local-cluster.ps1'
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$null, [ref]$parseErrors)
if ($parseErrors) { throw 'Cluster script has parse errors.' }
$loop = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.ForStatementAst] -and
        $node.Initializer.Extent.Text -ceq '$ancestor = $parent'
}, $true)
if ($null -eq $loop) { throw 'Ancestor check was not found.' }
$checkAncestors = [scriptblock]::Create($loop.Extent.Text)

function Assert-Throws([string]$Expected, [scriptblock]$Action) {
    try { & $Action } catch {
        if ($_.FullyQualifiedErrorId -ceq $Expected) { return }
        throw
    }
    throw "Expected error was not raised: $Expected"
}

$fixture = Join-Path ([IO.Path]::GetTempPath()) ('phase11b-cluster-test-' + [guid]::NewGuid().ToString())
$nested = Join-Path $fixture 'nested'
$file = Join-Path $nested 'file'
$junction = Join-Path $nested 'junction'
$runId = [guid]::NewGuid()
$existingCluster = Join-Path $nested ('phase11b-' + $runId.ToString())

try {
    [IO.Directory]::CreateDirectory($existingCluster) | Out-Null
    $parent = Get-Item -LiteralPath $nested
    if ($parent.Parent -isnot [IO.DirectoryInfo] -or $null -ne $parent.Parent.PSObject.Properties['PSIsContainer']) {
        throw 'Fixture did not reproduce the plain DirectoryInfo returned by Parent.'
    }
    & $checkAncestors
    Assert-Throws 'PHASE11B_CLUSTER_ROOT_EXISTS' {
        & $scriptPath -Stage Initialize -ClusterRoot $existingCluster -RunId $runId -Approval I_APPROVE_PHASE11B_INITIALIZE
    }
    Write-Output 'PASS nested directories and pre-init existing-root guard'

    $parent = Get-Item -LiteralPath ([IO.Path]::GetPathRoot($fixture))
    if ($null -ne $parent.Parent) { throw 'Fixture drive root must terminate the walk.' }
    & $checkAncestors
    Write-Output 'PASS drive-root termination'

    [IO.File]::WriteAllText($file, 'fixture')
    $parent = Get-Item -LiteralPath $file
    Assert-Throws 'PHASE11B_INVALID_CLUSTER_ANCESTOR' { & $checkAncestors }
    Write-Output 'PASS invalid file ancestor'

    New-Item -ItemType Junction -Path $junction -Target $existingCluster | Out-Null
    $parent = Get-Item -LiteralPath $junction
    Assert-Throws 'PHASE11B_INVALID_CLUSTER_ANCESTOR' { & $checkAncestors }
    Write-Output 'PASS reparse-point rejection'

    if ($ApprovedClusterRoot) {
        $parent = Get-Item -LiteralPath (Split-Path -Parent $ApprovedClusterRoot)
        & $checkAncestors
        if (Test-Path -LiteralPath $ApprovedClusterRoot) { throw 'Approved cluster root already exists.' }
        Write-Output 'PASS approved parent traversal and absent cluster root'
    }
} finally {
    if ([IO.Directory]::Exists($junction)) { [IO.Directory]::Delete($junction) }
    if ([IO.File]::Exists($file)) { [IO.File]::Delete($file) }
    foreach ($directory in @($existingCluster,$nested,$fixture)) {
        if ([IO.Directory]::Exists($directory)) { [IO.Directory]::Delete($directory) }
    }
}

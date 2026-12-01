[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Initialize','Start','Stop')][string]$Stage,
    [Parameter(Mandatory)][string]$ClusterRoot,
    [Parameter(Mandatory)][guid]$RunId,
    [Parameter(Mandatory)][string]$Approval,
    [string]$PgBin = 'C:\Program Files\PostgreSQL\17\bin',
    [ValidateSet('Vietnamese_Vietnam.1252')][string]$Locale
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($Approval -cne ('I_APPROVE_PHASE11B_' + $Stage.ToUpperInvariant())) { throw 'PHASE11B_STAGE_APPROVAL_REQUIRED' }
if (![IO.Path]::IsPathRooted($ClusterRoot) -or $RunId -eq [guid]::Empty) { throw 'PHASE11B_INVALID_CLUSTER_ROOT' }
$root = [IO.Path]::GetFullPath($ClusterRoot)
if ([IO.Path]::GetFileName($root) -cne ('phase11b-' + $RunId.ToString())) { throw 'PHASE11B_INVALID_CLUSTER_ROOT' }
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path.TrimEnd('\')
if ($root.StartsWith($repo + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'PHASE11B_CLUSTER_INSIDE_REPOSITORY' }
$parent = Get-Item -LiteralPath (Split-Path -Parent $root)
for ($ancestor = $parent; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
    if ($ancestor -isnot [IO.DirectoryInfo] -or ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'PHASE11B_INVALID_CLUSTER_ANCESTOR' }
}
$data = Join-Path $root 'data'
$marker = Join-Path $root 'phase11b.identity'
$identity = $RunId.ToString() + '|' + $data
function Invoke-PgTool([string]$Name, [string[]]$Arguments) {
    $executable = Join-Path $PgBin ($Name + '.exe')
    & $executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "PHASE11B_TOOL_FAILED: $Name ($LASTEXITCODE)" }
}

if ($Stage -eq 'Initialize') {
    if (Test-Path -LiteralPath $root) { throw 'PHASE11B_CLUSTER_ROOT_EXISTS' }
    New-Item -ItemType Directory -Path $root -ErrorAction Stop | Out-Null
    $arguments = @('-D',$data,'-U','phase11b_local','--encoding=UTF8','--auth=scram-sha-256','-W')
    if ($Locale) { $arguments += @('--locale-provider=libc', ('--locale=' + $Locale)) }
    Invoke-PgTool 'initdb' $arguments
    [IO.File]::WriteAllText($marker, $identity)
    return
}
foreach ($path in @($root,$data,$marker,(Join-Path $data 'PG_VERSION'))) {
    $item = Get-Item -LiteralPath $path
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'PHASE11B_CLUSTER_REPARSE_POINT' }
}
if ([IO.File]::ReadAllText($marker) -cne $identity -or (Get-Content -LiteralPath (Join-Path $data 'PG_VERSION') -Raw).Trim() -cne '17') {
    throw 'PHASE11B_CLUSTER_IDENTITY_MISMATCH'
}
if ($Stage -eq 'Stop') {
    Invoke-PgTool 'pg_ctl' @('-D',$data,'-w','-m','fast','stop')
    return
}
if (Test-Path -LiteralPath (Join-Path $data 'postmaster.pid')) { throw 'PHASE11B_CLUSTER_ALREADY_RUNNING_OR_STALE_PID' }
$listener = Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq 55432
if ($listener) { throw 'PHASE11B_PORT_IN_USE' }
Invoke-PgTool 'pg_ctl' @('-D',$data,'-l',(Join-Path $root 'postgres.log'),'-o','-h 127.0.0.1 -p 55432','-w','start')

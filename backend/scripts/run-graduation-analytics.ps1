[CmdletBinding(DefaultParameterSetName='Verify')]
param(
    [Parameter(Mandatory=$true)][string]$Manifest,
    [Parameter(Mandatory=$true)][string]$ManifestSha256,
    [Parameter(Mandatory=$true,ParameterSetName='Apply')][string]$Approval
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$vault = 'C:\path\to\local-backups\phase14-sancaulong'
$archive = Join-Path $vault 'singapore-graduation-c6ef0d004ac04122a2cd1d6e5d5b3faa.dump'
$credential = Join-Path $vault 'maintenance-credential.dpapi'
foreach ($path in @('C:\path\to\local-backups',$vault,$archive,$credential)) {
    if ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'GRADUATION_VAULT_PATH_REJECTED'
    }
}
$mode = '--verify-hosted'
if ($PSCmdlet.ParameterSetName -ceq 'Apply') {
    if ($Approval -cne ('I_APPROVE_GRADUATION_' + $ManifestSha256)) { throw 'GRADUATION_APPROVAL_REJECTED' }
    $mode = '--apply-hosted'
}
$secret = ConvertTo-SecureString ([IO.File]::ReadAllText($credential).Trim())
$previous = $env:PGPASSWORD
$pointer = [IntPtr]::Zero
try {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    $runner = Join-Path $PSScriptRoot 'seed-graduation-analytics.js'
    $arguments = @($mode,$archive,$Manifest,$ManifestSha256)
    if ($mode -ceq '--apply-hosted') { $arguments += $Approval }
    & node $runner @arguments
    exit $LASTEXITCODE
} finally {
    $env:PGPASSWORD = $previous
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $secret.Dispose()
}

[CmdletBinding()]
param(
    [ValidateSet('I_APPROVE_SANCAULONG_PHASE15_CLEANUP_493_MIGRATIONS_10_OWNERS_3')]
    [string]$Approval,
    [ValidateSet('CONTINUOUS_FREEZE_FROM_2026_11_28_054032Z')]
    [string]$WriteFreeze,
    [switch]$OfflineCheck
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe -CommandType Application).Source
$runner = Join-Path $PSScriptRoot 'phase15-hosted-release.js'
if ($OfflineCheck) {
    & $node $runner --offline
    exit $LASTEXITCODE
}
if (-not $Approval -or -not $WriteFreeze) { throw 'PHASE15_RELEASE_APPROVAL_AND_FREEZE_REQUIRED' }
if (Test-Path Env:PHASE15_RELEASE_PASSWORD) { throw 'PHASE15_EXISTING_RELEASE_CREDENTIAL_REJECTED' }

$secret = $null
$pointer = [IntPtr]::Zero
$exitCode = 1
try {
    $secret = Read-Host 'Mat khau cua grantor postgres tren sanCauLong' -AsSecureString
    if ($secret.Length -eq 0) { throw 'PHASE15_RELEASE_PASSWORD_REQUIRED' }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE15_RELEASE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero
    $secret.Dispose()
    $secret = $null
    & $node $runner $Approval $WriteFreeze
    $exitCode = $LASTEXITCODE
} finally {
    Remove-Item Env:PHASE15_RELEASE_PASSWORD -ErrorAction SilentlyContinue
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($secret) { $secret.Dispose() }
}
exit $exitCode

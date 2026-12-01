[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)]
    [ValidateSet('I_APPROVE_TEMPORARY_PHASE15_SEQUENCE_SELECT','I_APPROVE_PHASE15_SEQUENCE_SELECT_RECOVERY')]
    [string]$Approval,
    [switch]$ConfirmContinuousWriteFreezeAndRestrictedVault
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $ConfirmContinuousWriteFreezeAndRestrictedVault) { throw 'PHASE15_FREEZE_AND_VAULT_CONFIRMATION_REQUIRED' }
if (Test-Path Env:PHASE15_SEQUENCE_GRANTOR_PASSWORD) { throw 'PHASE15_EXISTING_CREDENTIAL_INPUT_REJECTED' }

$node = (Get-Command node.exe -CommandType Application).Source
$entry = Join-Path $PSScriptRoot 'phase15-sequence-access.js'
$secret = $null
$pointer = [IntPtr]::Zero
$exitCode = 1
try {
    $secret = Read-Host 'Mat khau cua postgres tren dung sanCauLong' -AsSecureString
    if ($secret.Length -eq 0) { throw 'PHASE15_GRANTOR_PASSWORD_REQUIRED' }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE15_SEQUENCE_GRANTOR_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero
    $secret.Dispose()
    $secret = $null
    & $node $entry $Approval
    $exitCode = $LASTEXITCODE
} finally {
    Remove-Item Env:PHASE15_SEQUENCE_GRANTOR_PASSWORD -ErrorAction SilentlyContinue
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($secret) { $secret.Dispose() }
}
exit $exitCode

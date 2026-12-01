[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$IsolatedEvidence,
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{64}$')][string]$IsolatedEvidenceSha256,
    [Parameter(Mandatory=$true)][ValidateSet('APPLY_M14_ONLY_SANCAULONG_WRITERS_PAUSED')][string]$Approval
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$evidence = (Resolve-Path -LiteralPath $IsolatedEvidence).Path
if ((Get-FileHash -LiteralPath $evidence -Algorithm SHA256).Hash -ne $IsolatedEvidenceSha256 -or
    (Get-Content -LiteralPath $evidence -Raw | ConvertFrom-Json).status -cne 'ISOLATED_PASS' -or
    (Test-Path Env:PHASE16_MIGRATION_PASSWORD)) { throw 'PHASE16_M14_EVIDENCE_OR_ENV_REJECTED' }
$secret = Read-Host 'sanCauLong postgres migration password' -AsSecureString
$pointer = [IntPtr]::Zero
$result = 1
try {
    if ($secret.Length -eq 0) { throw 'PHASE16_M14_CREDENTIAL_REQUIRED' }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE16_MIGRATION_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero
    node (Join-Path $PSScriptRoot 'phase16-m14.js') --hosted $evidence $IsolatedEvidenceSha256.ToLowerInvariant() $Approval
    $result = $LASTEXITCODE
} finally {
    Remove-Item Env:PHASE16_MIGRATION_PASSWORD -ErrorAction SilentlyContinue
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $secret.Dispose()
}
exit $result

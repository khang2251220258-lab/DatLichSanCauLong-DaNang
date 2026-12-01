[CmdletBinding(DefaultParameterSetName = 'Probe')]
param(
    [Parameter(ParameterSetName = 'Offline')][switch]$OfflineCheck,
    [Parameter(ParameterSetName = 'Plan')][switch]$PrintProvisioningPlan,
    [Parameter(ParameterSetName = 'Probe')][switch]$Singapore
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$runner = Join-Path $PSScriptRoot 'phase16-runtime-probe.js'
if ($PrintProvisioningPlan) {
    node $runner --print-provisioning-plan
    exit $LASTEXITCODE
}
if ($OfflineCheck) {
    node $runner --offline
    exit $LASTEXITCODE
}
if ((Test-Path Env:PHASE16_RUNTIME_ROLE) -or (Test-Path Env:PHASE16_RUNTIME_PASSWORD)) {
    throw 'PHASE16_EXISTING_CREDENTIAL_INPUT_REJECTED'
}
$secret = $null
$pointer = [IntPtr]::Zero
$exitCode = 1
try {
    $env:PHASE16_RUNTIME_ROLE = Read-Host 'Existing dedicated sanCauLong runtime role'
    $secret = Read-Host 'Password for the dedicated runtime role' -AsSecureString
    if ($secret.Length -eq 0) { throw 'PHASE16_DEDICATED_RUNTIME_CREDENTIAL_REQUIRED' }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $env:PHASE16_RUNTIME_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero
    $secret.Dispose()
    $secret = $null
    if ($Singapore) { node $runner --singapore }
    else { node $runner }
    $exitCode = $LASTEXITCODE
} finally {
    Remove-Item Env:PHASE16_RUNTIME_ROLE,Env:PHASE16_RUNTIME_PASSWORD -ErrorAction SilentlyContinue
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($secret) { $secret.Dispose() }
}
exit $exitCode

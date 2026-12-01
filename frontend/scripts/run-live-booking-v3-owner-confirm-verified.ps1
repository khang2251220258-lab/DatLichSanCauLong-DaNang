param(
  [Parameter(Mandatory = $true)][string]$Approval,
  [Parameter(Mandatory = $true)][string]$SimulatedDepositDeclaration
)
$ErrorActionPreference = 'Stop'
if ($Approval -cne 'I_APPROVE_ONE_BOOKING_2_OWNER_CONFIRM_ONLY_RUN') { throw 'BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL_MISSING' }
if ($SimulatedDepositDeclaration -cne 'I_DECLARE_BOOKING_2_DEPOSIT_IS_SIMULATED_FOR_DEMO') { throw 'BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION_MISSING' }

function Invoke-GuardedBooking2Verifier {
  param([Parameter(Mandatory = $true)][string]$NpmScript,[Parameter(Mandatory = $true)][string]$Prompt)
  $securePassword = Read-Host $Prompt -AsSecureString
  $passwordBstr = [IntPtr]::Zero
  $plainPassword = $null
  $encodedPassword = $null
  try {
    $passwordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordBstr)
    $encodedPassword = [Uri]::EscapeDataString($plainPassword)
    $env:NODE_ENV = 'development'
    $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:$encodedPassword@127.0.0.1:5432/booking_v3_demo"
    $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
    $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
    Set-Location 'C:\path\to\project\backend'
    npm.cmd run $NpmScript
    $verifierExit = $LASTEXITCODE
    if ($verifierExit -ne 0) { throw "$NpmScript blocked with exit code $verifierExit" }
  } finally {
    Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
    Remove-Item Env:BOOKING_V3_DEMO_DATABASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID -ErrorAction SilentlyContinue
    Remove-Item Env:BOOKING_V3_DEMO_TARGET_FINGERPRINT -ErrorAction SilentlyContinue
    $encodedPassword = $null
    $plainPassword = $null
    if ($passwordBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr) }
    if ($null -ne $securePassword) { $securePassword.Dispose() }
  }
}

function Assert-NoDatabaseCredential {
  if (Test-Path Env:BOOKING_V3_DEMO_DATABASE_URL) { throw 'PLAYWRIGHT_DATABASE_CREDENTIAL_INHERITANCE_BLOCKED' }
  if (Test-Path Env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID) { throw 'PLAYWRIGHT_DATABASE_IDENTITY_ENV_INHERITANCE_BLOCKED' }
  if (Test-Path Env:BOOKING_V3_DEMO_TARGET_FINGERPRINT) { throw 'PLAYWRIGHT_DATABASE_IDENTITY_ENV_INHERITANCE_BLOCKED' }
  if (Test-Path Env:NODE_ENV) { throw 'PLAYWRIGHT_DATABASE_ENV_SCOPE_NOT_CLEARED' }
}

$liveExit = $null
$postVerifyExit = $null
try {
  Invoke-GuardedBooking2Verifier -NpmScript 'reconcile:booking-v3:demo-booking2' -Prompt 'Demo PostgreSQL password for fresh Booking #2 reconciliation'
  Assert-NoDatabaseCredential
  Set-Location 'C:\path\to\project\frontend'
  npm.cmd run test:e2e:booking-v3-demo:owner-confirm-only -- -Approval $Approval -SimulatedDepositDeclaration $SimulatedDepositDeclaration
  $liveExit = $LASTEXITCODE
} finally {
  Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_TARGET_FINGERPRINT -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_CONFIRMATION -ErrorAction SilentlyContinue
}

try {
  Invoke-GuardedBooking2Verifier -NpmScript 'verify:booking-v3:demo-booking2-post-confirm' -Prompt 'Re-enter demo PostgreSQL password for authoritative post-confirm verification'
  $postVerifyExit = 0
} catch {
  $postVerifyExit = 1
  Write-Warning $_
}

if ($liveExit -ne 0) { throw "LIVE OWNER CONFIRM: BLOCKED (runner exit $liveExit); post-verification exit $postVerifyExit; DO NOT RETRY" }
if ($postVerifyExit -ne 0) { throw 'LIVE OWNER CONFIRM: RESULT_UNKNOWN; PostgreSQL post-verification failed; DO NOT RETRY' }
Write-Host 'LIVE OWNER CONFIRM: PASS'
Write-Host 'BOOKING #2: CONFIRMED / POSTGRESQL VERIFIED'

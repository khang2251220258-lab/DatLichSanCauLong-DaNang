param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('I_APPROVE_BOOKING_V3_LIVE_TEST_WRITES')]
  [string]$ConfirmRun
)

$ErrorActionPreference = 'Stop'
$expectedWriteApproval = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'

if ($env:BOOKING_V3_REHEARSAL_CONFIRM -ne $expectedWriteApproval) {
  throw 'BOOKING_V3_REHEARSAL_APPROVAL_REQUIRED'
}

$env:BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM = $ConfirmRun
$env:DATABASE_URL = $null
$env:DIRECT_URL = $null
$integrationExitCode = 1
try {
  node scripts/run-booking-v3-integration.js
  $integrationExitCode = $LASTEXITCODE
}
finally {
  Remove-Item Env:BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM -ErrorAction SilentlyContinue
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:DIRECT_URL -ErrorAction SilentlyContinue
}

exit $integrationExitCode

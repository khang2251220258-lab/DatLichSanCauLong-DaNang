param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('I_APPROVE_BOOKING_V3_DIRECT_CONCURRENCY_WRITES')]
  [string]$ConfirmRun
)

$ErrorActionPreference = 'Stop'
if ($env:BOOKING_V3_REHEARSAL_CONFIRM -ne 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES') {
  throw 'BOOKING_V3_REHEARSAL_APPROVAL_REQUIRED'
}

$env:BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM = 'I_APPROVE_BOOKING_V3_LIVE_TEST_WRITES'
$env:BOOKING_V3_REHEARSAL_DIRECT_CONCURRENCY_CONFIRM = $ConfirmRun
$env:DATABASE_URL = $null
$env:DIRECT_URL = $null
$integrationExitCode = 1
try {
  node scripts/run-booking-v3-direct-integration.js
  $integrationExitCode = $LASTEXITCODE
}
finally {
  Remove-Item Env:BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_REHEARSAL_DIRECT_CONCURRENCY_CONFIRM -ErrorAction SilentlyContinue
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:DIRECT_URL -ErrorAction SilentlyContinue
}

exit $integrationExitCode

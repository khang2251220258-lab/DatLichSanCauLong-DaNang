param(
  [Parameter(Mandatory = $true)]
  [string]$Approval
)
$ErrorActionPreference = 'Stop'
if ($Approval -cne 'I_APPROVE_ONE_BOOKING_V3_DEMO_RUN') {
  throw 'BOOKING_V3_DEMO_LIVE_APPROVAL_MISSING'
}
$env:BOOKING_V3_DEMO_LIVE_APPROVAL = $Approval
$env:BOOKING_V3_DEMO_WRITE_CONFIRMATION = 'CREATE_AND_CONFIRM_ONE_DIRECT_BOOKING_VIA_UI'
try {
  node scripts/run-live-booking-v3-demo.js
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Remove-Item Env:BOOKING_V3_DEMO_LIVE_APPROVAL -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_WRITE_CONFIRMATION -ErrorAction SilentlyContinue
}

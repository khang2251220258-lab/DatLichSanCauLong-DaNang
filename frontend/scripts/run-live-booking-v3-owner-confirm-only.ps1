param(
  [Parameter(Mandatory = $true)][string]$Approval,
  [Parameter(Mandatory = $true)][string]$SimulatedDepositDeclaration
)
$ErrorActionPreference = 'Stop'
if ($Approval -cne 'I_APPROVE_ONE_BOOKING_2_OWNER_CONFIRM_ONLY_RUN') { throw 'BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL_MISSING' }
if ($SimulatedDepositDeclaration -cne 'I_DECLARE_BOOKING_2_DEPOSIT_IS_SIMULATED_FOR_DEMO') { throw 'BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION_MISSING' }
$env:BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL = $Approval
$env:BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION = $SimulatedDepositDeclaration
$env:BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_CONFIRMATION = 'CONFIRM_EXACT_BOOKING_2_SIMULATED_DEPOSIT_VIA_UI'
try {
  node scripts/run-live-booking-v3-owner-confirm-only.js
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Remove-Item Env:BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_APPROVAL -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_SIMULATED_DEPOSIT_DECLARATION -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_OWNER_CONFIRM_ONLY_CONFIRMATION -ErrorAction SilentlyContinue
}

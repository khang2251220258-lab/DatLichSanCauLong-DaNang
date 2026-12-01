param()
$ErrorActionPreference = 'Stop'
$securePassword = $null
$bstr = [IntPtr]::Zero
try {
  $securePassword = Read-Host 'PostgreSQL password for booking_v3_demo_runner' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $escapedPassword = [Uri]::EscapeDataString($plainPassword)
  $env:NODE_ENV = 'development'
  $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:$escapedPassword@127.0.0.1:5432/booking_v3_demo?schema=public"
  $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
  $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
  npm.cmd run verify:booking-v3:demo-booking4
  if ($LASTEXITCODE -ne 0) { throw "BOOKING4_VERIFICATION_BLOCKED_EXIT_$LASTEXITCODE" }
} finally {
  Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID -ErrorAction SilentlyContinue
  Remove-Item Env:BOOKING_V3_DEMO_TARGET_FINGERPRINT -ErrorAction SilentlyContinue
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  if ($securePassword) { $securePassword.Dispose() }
  Remove-Variable plainPassword,escapedPassword -ErrorAction SilentlyContinue
}

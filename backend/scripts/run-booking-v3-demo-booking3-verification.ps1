param(
    [string]$BaselinePath = '.booking-v3-demo\booking_v3_demo_cc0bb34f-08fa-4e72-b5cb-86617a10ec92_post_confirm.json',
    [string]$SourceManifestPath = '.booking-v3-demo\demo_manual_38d55d3e-b8f7-481c-8924-4b50a92c1659.json'
)

$ErrorActionPreference = 'Stop'
$databasePassword = Read-Host 'booking_v3_demo_runner password' -AsSecureString
$databaseBstr = [IntPtr]::Zero
try {
    $databaseBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($databasePassword)
    $plainDatabasePassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($databaseBstr)
    $encodedDatabasePassword = [Uri]::EscapeDataString($plainDatabasePassword)
    $env:NODE_ENV = 'development'
    $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:${encodedDatabasePassword}@127.0.0.1:5432/booking_v3_demo"
    $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
    $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
    $env:BOOKING_V3_DEMO_BOOKING3_BASELINE_PATH = (Resolve-Path -LiteralPath $BaselinePath).Path
    $env:BOOKING_V3_DEMO_BOOKING3_SOURCE_MANIFEST_PATH = (Resolve-Path -LiteralPath $SourceManifestPath).Path
    npm.cmd run verify:booking-v3:demo-booking3
    if ($LASTEXITCODE -ne 0) { throw "BOOKING3_VERIFICATION_BLOCKED_EXIT_$LASTEXITCODE" }
} finally {
    @('NODE_ENV','BOOKING_V3_DEMO_DATABASE_URL','BOOKING_V3_DEMO_EXPECTED_DATABASE_OID',
      'BOOKING_V3_DEMO_TARGET_FINGERPRINT','BOOKING_V3_DEMO_BOOKING3_BASELINE_PATH',
      'BOOKING_V3_DEMO_BOOKING3_SOURCE_MANIFEST_PATH') |
      ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    $plainDatabasePassword = $encodedDatabasePassword = $null
    if ($databaseBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($databaseBstr) }
    if ($databasePassword) { $databasePassword.Dispose() }
}

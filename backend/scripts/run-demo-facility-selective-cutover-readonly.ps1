param(
    [Parameter(Mandatory = $true)][string]$ImportResultPath,
    [string]$OutputPath,
    [string]$ActivatedDemoId,
    [switch]$Precheck
)

$ErrorActionPreference = 'Stop'
$databasePassword = Read-Host 'booking_v3_demo_runner password' -AsSecureString
$databaseBstr = [IntPtr]::Zero

try {
    if (-not $Precheck -and [string]::IsNullOrWhiteSpace($OutputPath)) { throw 'SELECTIVE_CUTOVER_OUTPUT_REQUIRED' }
    if (-not $Precheck -and (Test-Path -LiteralPath $OutputPath)) { throw 'SELECTIVE_CUTOVER_OUTPUT_ALREADY_EXISTS' }
    $databaseBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($databasePassword)
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($databaseBstr)
    $encodedPassword = [Uri]::EscapeDataString($plainPassword)

    $env:NODE_ENV = 'development'
    $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:${encodedPassword}@127.0.0.1:5432/booking_v3_demo"
    $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
    $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
    $env:BOOKING_V3_DEMO_PUBLIC_API_BASE_URL = 'http://localhost:3000/api/v1'

    if ($Precheck -and -not [string]::IsNullOrWhiteSpace($ActivatedDemoId)) { throw 'SELECTIVE_CUTOVER_PRECHECK_SUBSET_FORBIDDEN' }
    if (-not [string]::IsNullOrWhiteSpace($ActivatedDemoId) -and $ActivatedDemoId -ne 'DEMO-FAC-005') { throw 'SELECTIVE_CUTOVER_ACTIVATED_SUBSET_INVALID' }
    if ($Precheck) {
        npm.cmd run verify:demo-facilities:selective-cutover -- --import-result $ImportResultPath --precheck
    } elseif (-not [string]::IsNullOrWhiteSpace($ActivatedDemoId)) {
        npm.cmd run verify:demo-facilities:selective-cutover -- --import-result $ImportResultPath --output $OutputPath --activated-demo-id $ActivatedDemoId
    } else {
        npm.cmd run verify:demo-facilities:selective-cutover -- --import-result $ImportResultPath --output $OutputPath
    }
    if ($LASTEXITCODE -ne 0) { throw "SELECTIVE_CUTOVER_VERIFIER_BLOCKED_EXIT_$LASTEXITCODE" }
} finally {
    @(
        'NODE_ENV',
        'BOOKING_V3_DEMO_DATABASE_URL',
        'BOOKING_V3_DEMO_EXPECTED_DATABASE_OID',
        'BOOKING_V3_DEMO_TARGET_FINGERPRINT',
        'BOOKING_V3_DEMO_PUBLIC_API_BASE_URL'
    ) | ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    $plainPassword = $encodedPassword = $null
    if ($databaseBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($databaseBstr) }
    if ($databasePassword) { $databasePassword.Dispose() }
}

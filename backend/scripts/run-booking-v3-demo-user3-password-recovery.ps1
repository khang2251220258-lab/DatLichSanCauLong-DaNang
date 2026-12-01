param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('I_APPROVE_RESET_USER_3_PASSWORD_IN_BOOKING_V3_DEMO')]
    [string]$Approval
)

$ErrorActionPreference = 'Stop'
$databasePassword = Read-Host 'booking_v3_demo_runner password' -AsSecureString
$newPassword = Read-Host 'New password for demo User #3' -AsSecureString
$confirmPassword = Read-Host 'Confirm new password for demo User #3' -AsSecureString
$databaseBstr = [IntPtr]::Zero
$newPasswordBstr = [IntPtr]::Zero
$confirmPasswordBstr = [IntPtr]::Zero

try {
    $databaseBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($databasePassword)
    $newPasswordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($newPassword)
    $confirmPasswordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($confirmPassword)
    $plainDatabasePassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($databaseBstr)
    $plainNewPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($newPasswordBstr)
    $plainConfirmPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($confirmPasswordBstr)
    if ($plainNewPassword -cne $plainConfirmPassword) { throw 'USER3_PASSWORD_CONFIRMATION_MISMATCH' }
    $encodedDatabasePassword = [Uri]::EscapeDataString($plainDatabasePassword)

    $env:NODE_ENV = 'development'
    $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:${encodedDatabasePassword}@127.0.0.1:5432/booking_v3_demo"
    $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
    $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
    $env:BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_CONFIRMATION = $Approval
    $env:BOOKING_V3_DEMO_USER3_NEW_PASSWORD = $plainNewPassword

    npm.cmd run recover:booking-v3:demo-user3-password
    if ($LASTEXITCODE -ne 0) { throw "USER3_PASSWORD_RECOVERY_BLOCKED_EXIT_$LASTEXITCODE" }
} finally {
    @(
        'NODE_ENV',
        'BOOKING_V3_DEMO_DATABASE_URL',
        'BOOKING_V3_DEMO_EXPECTED_DATABASE_OID',
        'BOOKING_V3_DEMO_TARGET_FINGERPRINT',
        'BOOKING_V3_DEMO_USER3_PASSWORD_RECOVERY_CONFIRMATION',
        'BOOKING_V3_DEMO_USER3_NEW_PASSWORD'
    ) | ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    $plainDatabasePassword = $plainNewPassword = $plainConfirmPassword = $encodedDatabasePassword = $null
    if ($databaseBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($databaseBstr) }
    if ($newPasswordBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($newPasswordBstr) }
    if ($confirmPasswordBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($confirmPasswordBstr) }
    if ($databasePassword) { $databasePassword.Dispose() }
    if ($newPassword) { $newPassword.Dispose() }
    if ($confirmPassword) { $confirmPassword.Dispose() }
}

param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$DatabaseName,
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedAdminFingerprint,
    [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$CaPath,
    [Parameter(Mandatory = $true)][ValidateSet('CREATE_EXACT_PRODUCTION_READ_ONLY_AUDITOR')][string]$Approval
)

$ErrorActionPreference = 'Stop'
$adminSecurePassword = $null
$roleSecurePassword = $null
$roleSecurePasswordConfirmation = $null
$adminBstr = [IntPtr]::Zero
$roleBstr = [IntPtr]::Zero
$roleConfirmationBstr = [IntPtr]::Zero
$adminPassword = $null
$rolePassword = $null
$rolePasswordConfirmation = $null
$adminUrl = $null
$hostName = "db.$ProjectRef.supabase.co"
$environmentNames = @(
    'PRODUCTION_ROLE_ADMIN_DATABASE_URL', 'PRODUCTION_ROLE_PROJECT_REF',
    'PRODUCTION_ROLE_EXPECTED_HOST', 'PRODUCTION_ROLE_EXPECTED_DATABASE',
    'PRODUCTION_ROLE_EXPECTED_ADMIN_USER', 'PRODUCTION_ROLE_TARGET_FINGERPRINT',
    'PRODUCTION_ROLE_CA_PATH', 'PRODUCTION_ROLE_NEW_PASSWORD', 'PRODUCTION_ROLE_APPROVAL'
)

try {
    $adminSecurePassword = Read-Host 'Production postgres administrator password' -AsSecureString
    $roleSecurePassword = Read-Host 'New production_auditor password (minimum 24 characters)' -AsSecureString
    $roleSecurePasswordConfirmation = Read-Host 'Confirm new production_auditor password' -AsSecureString
    $adminBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($adminSecurePassword)
    $roleBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($roleSecurePassword)
    $roleConfirmationBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($roleSecurePasswordConfirmation)
    $adminPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($adminBstr)
    $rolePassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($roleBstr)
    $rolePasswordConfirmation = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($roleConfirmationBstr)
    if ($rolePassword -cne $rolePasswordConfirmation) { throw 'PRODUCTION_ROLE_PASSWORD_CONFIRMATION_MISMATCH' }
    if ($rolePassword.Length -lt 24) { throw 'PRODUCTION_ROLE_PASSWORD_TOO_SHORT' }

    $encodedAdminPassword = [Uri]::EscapeDataString($adminPassword)
    $encodedDatabase = [Uri]::EscapeDataString($DatabaseName)
    $adminUrl = "postgresql://postgres:${encodedAdminPassword}@${hostName}:5432/${encodedDatabase}"
    $env:PRODUCTION_ROLE_ADMIN_DATABASE_URL = $adminUrl
    $env:PRODUCTION_ROLE_PROJECT_REF = $ProjectRef
    $env:PRODUCTION_ROLE_EXPECTED_HOST = $hostName
    $env:PRODUCTION_ROLE_EXPECTED_DATABASE = $DatabaseName
    $env:PRODUCTION_ROLE_EXPECTED_ADMIN_USER = 'postgres'
    $env:PRODUCTION_ROLE_TARGET_FINGERPRINT = $ExpectedAdminFingerprint
    $env:PRODUCTION_ROLE_CA_PATH = (Resolve-Path -LiteralPath $CaPath).Path
    $env:PRODUCTION_ROLE_NEW_PASSWORD = $rolePassword
    $env:PRODUCTION_ROLE_APPROVAL = $Approval

    npm.cmd run provision:production:audit-role
    if ($LASTEXITCODE -ne 0) { throw "PRODUCTION_ROLE_PROVISIONING_BLOCKED_EXIT_$LASTEXITCODE" }
}
finally {
    foreach ($name in $environmentNames) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
    $adminUrl = $null
    $adminPassword = $null
    $rolePassword = $null
    $rolePasswordConfirmation = $null
    foreach ($bstr in @($adminBstr, $roleBstr, $roleConfirmationBstr)) {
        if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    }
    if ($null -ne $adminSecurePassword) { $adminSecurePassword.Dispose() }
    if ($null -ne $roleSecurePassword) { $roleSecurePassword.Dispose() }
    if ($null -ne $roleSecurePasswordConfirmation) { $roleSecurePasswordConfirmation.Dispose() }
}

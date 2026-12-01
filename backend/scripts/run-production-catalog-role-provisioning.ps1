param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedAdminFingerprint,
    [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$CaPath,
    [Parameter(Mandatory = $true)][ValidateSet('CREATE_EXACT_PRODUCTION_CATALOG_READER')][string]$Approval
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
$hostName = 'db.bbjziuzimhvqqxzmsenq.supabase.co'
$environmentNames = @(
    'PRODUCTION_CATALOG_ADMIN_DATABASE_URL', 'PRODUCTION_CATALOG_TARGET_FINGERPRINT',
    'PRODUCTION_CATALOG_CA_PATH', 'PRODUCTION_CATALOG_NEW_PASSWORD',
    'PRODUCTION_CATALOG_ROLE_APPROVAL'
)

try {
    $adminSecurePassword = Read-Host 'Production postgres administrator password' -AsSecureString
    $roleSecurePassword = Read-Host 'New production_catalog_reader password (minimum 24 characters)' -AsSecureString
    $roleSecurePasswordConfirmation = Read-Host 'Confirm new production_catalog_reader password' -AsSecureString
    $adminBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($adminSecurePassword)
    $roleBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($roleSecurePassword)
    $roleConfirmationBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($roleSecurePasswordConfirmation)
    $adminPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($adminBstr)
    $rolePassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($roleBstr)
    $rolePasswordConfirmation = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($roleConfirmationBstr)
    if ($rolePassword -cne $rolePasswordConfirmation) { throw 'PRODUCTION_CATALOG_ROLE_PASSWORD_CONFIRMATION_MISMATCH' }
    if ($rolePassword.Length -lt 24) { throw 'PRODUCTION_CATALOG_ROLE_PASSWORD_TOO_SHORT' }

    $encodedAdminPassword = [Uri]::EscapeDataString($adminPassword)
    $adminUrl = "postgresql://postgres:${encodedAdminPassword}@${hostName}:5432/postgres"
    $env:PRODUCTION_CATALOG_ADMIN_DATABASE_URL = $adminUrl
    $env:PRODUCTION_CATALOG_TARGET_FINGERPRINT = $ExpectedAdminFingerprint
    $env:PRODUCTION_CATALOG_CA_PATH = (Resolve-Path -LiteralPath $CaPath).Path
    $env:PRODUCTION_CATALOG_NEW_PASSWORD = $rolePassword
    $env:PRODUCTION_CATALOG_ROLE_APPROVAL = $Approval

    npm.cmd run provision:production:catalog-role
    if ($LASTEXITCODE -ne 0) { throw "PRODUCTION_CATALOG_ROLE_PROVISIONING_BLOCKED_EXIT_$LASTEXITCODE" }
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

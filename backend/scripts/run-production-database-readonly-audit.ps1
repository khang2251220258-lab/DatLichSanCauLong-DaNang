param(
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$DatabaseName,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$DatabaseUser,
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedFingerprint,
    [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$CaPath
)

$ErrorActionPreference = 'Stop'
$securePassword = $null
$passwordBstr = [IntPtr]::Zero
$plainPassword = $null
$targetUrl = $null
$hostName = "db.$ProjectRef.supabase.co"
$environmentNames = @(
    'PRODUCTION_AUDIT_DATABASE_URL', 'PRODUCTION_AUDIT_PROJECT_REF',
    'PRODUCTION_AUDIT_EXPECTED_HOST', 'PRODUCTION_AUDIT_EXPECTED_DATABASE',
    'PRODUCTION_AUDIT_EXPECTED_USER', 'PRODUCTION_AUDIT_TARGET_FINGERPRINT',
    'PRODUCTION_AUDIT_CA_PATH'
)

try {
    $securePassword = Read-Host 'PostgreSQL production read-only audit password' -AsSecureString
    $passwordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordBstr)
    $encodedUser = [Uri]::EscapeDataString($DatabaseUser)
    $encodedPassword = [Uri]::EscapeDataString($plainPassword)
    $encodedDatabase = [Uri]::EscapeDataString($DatabaseName)
    $targetUrl = "postgresql://${encodedUser}:${encodedPassword}@${hostName}:5432/${encodedDatabase}"

    $env:PRODUCTION_AUDIT_DATABASE_URL = $targetUrl
    $env:PRODUCTION_AUDIT_PROJECT_REF = $ProjectRef
    $env:PRODUCTION_AUDIT_EXPECTED_HOST = $hostName
    $env:PRODUCTION_AUDIT_EXPECTED_DATABASE = $DatabaseName
    $env:PRODUCTION_AUDIT_EXPECTED_USER = $DatabaseUser
    $env:PRODUCTION_AUDIT_TARGET_FINGERPRINT = $ExpectedFingerprint
    $env:PRODUCTION_AUDIT_CA_PATH = (Resolve-Path -LiteralPath $CaPath).Path

    npm.cmd run audit:production:read-only
    if ($LASTEXITCODE -ne 0) { throw "PRODUCTION_READ_ONLY_AUDIT_BLOCKED_EXIT_$LASTEXITCODE" }
}
finally {
    foreach ($name in $environmentNames) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
    $targetUrl = $null
    $plainPassword = $null
    if ($passwordBstr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr)
        $passwordBstr = [IntPtr]::Zero
    }
    if ($null -ne $securePassword) { $securePassword.Dispose() }
}

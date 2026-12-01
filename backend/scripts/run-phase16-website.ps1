[CmdletBinding(DefaultParameterSetName='SaveCredential')]
param(
    [Parameter(Mandatory=$true,ParameterSetName='SaveCredential')][switch]$SaveCredential,
    [Parameter(Mandatory=$true,ParameterSetName='Start')][string]$FrontendOrigin,
    [Parameter(Mandatory=$true,ParameterSetName='Start')]
    [ValidateSet('I_APPROVE_PHASE16_RESTRICTED_WEBSITE_ACTIVATION','I_APPROVE_PHASE17_SINGAPORE_CUTOVER')][string]$Approval,
    [ValidateSet('Sydney','Singapore')][string]$Region = 'Sydney',
    [Parameter(ParameterSetName='Start')][ValidateRange(1024,65535)][int]$Port = 3300
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$vault = 'C:\path\to\local-backups\phase14-sancaulong'
$singapore = $Region -eq 'Singapore'
$project = if ($singapore) { 'wpmwlmmyllivahwuhpmv' } else { 'bbjziuzimhvqqxzmsenq' }
$caName = if ($singapore) { 'supabase-singapore-ca.crt' } else { 'supabase-ca.crt' }
$credentialName = if ($singapore) { 'runtime-primary.dpapi' } else { 'runtime-secondary.dpapi' }
$credentialPath = Join-Path $vault $credentialName
if (!$SaveCredential) {
    $expectedApproval = if ($singapore) { 'I_APPROVE_PHASE17_SINGAPORE_CUTOVER' } else { 'I_APPROVE_PHASE16_RESTRICTED_WEBSITE_ACTIVATION' }
    if ($Approval -cne $expectedApproval) { throw 'PHASE17_WEBSITE_TARGET_APPROVAL_REQUIRED' }
}
foreach ($directory in @('C:\path\to\local-backups', $vault)) {
    if ((Get-Item -LiteralPath $directory).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'PHASE16_RUNTIME_VAULT_REJECTED'
    }
}
if ($SaveCredential) {
    if (Test-Path -LiteralPath $credentialPath) { throw 'PHASE16_RUNTIME_CREDENTIAL_ALREADY_EXISTS' }
    $password = Read-Host "Verified booking_runtime password for $Region" -AsSecureString
    try {
        if (!$password.Length) { throw 'PHASE16_RUNTIME_PASSWORD_REQUIRED' }
        $encrypted = ConvertFrom-SecureString -SecureString $password
        $stream = [IO.File]::Open($credentialPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try {
            $bytes = [Text.Encoding]::ASCII.GetBytes($encrypted)
            $stream.Write($bytes, 0, $bytes.Length)
        } finally { $stream.Dispose() }
    } finally { $password.Dispose() }
    Write-Output 'PHASE16_RUNTIME_CREDENTIAL_SAVED'
    return
}

$origin = [uri]$FrontendOrigin
if (!$origin.IsAbsoluteUri -or $origin.Scheme -cne 'https' -or $origin.UserInfo -or
    $origin.AbsolutePath -cne '/' -or $origin.Query -or $origin.Fragment) { throw 'PHASE16_HTTPS_ORIGIN_REQUIRED' }
$file = Get-Item -LiteralPath $credentialPath
if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'PHASE16_RUNTIME_CREDENTIAL_REJECTED' }
$password = ConvertTo-SecureString -String ([IO.File]::ReadAllText($file.FullName))
$pointer = [IntPtr]::Zero
$saved = @{}
$backend = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$settings = @{
    NODE_ENV='production'; BIND_HOST='127.0.0.1'; PORT="$Port"
    FRONTEND_URL=$origin.GetLeftPart([UriPartial]::Authority)
    DATABASE_CA_PATH=(Join-Path $backend "certs\$caName")
    PUBLIC_CATALOG_ONLY='0'; BOOKING_FLOW_VERSION='3'; BOOKING_V3_FLOW_VARIANT='DIRECT_OWNER_CONTACT'
    EXCLUSIVE_ROLES_SCHEMA_VERIFIED='1'; BOOKING_TERMS_V2_SCHEMA_VERIFIED='1'
    BOOKING_TERMS_V2_ENABLED='1'; RECURRING_V3_DIRECT_ENABLED='1'
    BOOKING_V3_MANUAL_REHEARSAL='0'; BOOKING_V3_DEMO_MANUAL='0'; BOOKING_PHASE12_UAT='0'
}
if ($origin.Host -ceq 'localhost') {
    $settings.GOOGLE_OAUTH_REDIRECT_URI = $settings.FRONTEND_URL + '/api/v1/auth/google/callback'
}
Push-Location $backend
try {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
    $encoded = [Uri]::EscapeDataString([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer))
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero
    $settings.DATABASE_URL = "postgresql://booking_runtime:${encoded}@db.$project.supabase.co:5432/postgres"
    $encoded = $null
    foreach ($name in $settings.Keys) {
        $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, [string]$settings[$name], 'Process')
    }
    $settings.Remove('DATABASE_URL')
    node src/server.js
    if ($LASTEXITCODE -ne 0) { throw 'PHASE16_WEBSITE_START_OR_RUNTIME_FAILED' }
} finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $password.Dispose()
    Pop-Location
}

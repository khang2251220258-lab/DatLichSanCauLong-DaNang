[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$ApprovalPath,

    [Parameter(Mandatory = $true)]
    [string]$ApprovalId,

    [Parameter(Mandatory = $true)]
    [string]$WriteApproval
)

$ErrorActionPreference = 'Stop'
$backendRoot = Split-Path -Parent $PSScriptRoot
Set-Location $backendRoot

$expectedWriteApproval = 'I_APPROVE_ONE_NEW_EXACT_SUBSET_43_DEMO_IMPORT'
$normalizedApprovalId = $ApprovalId.Trim().ToLowerInvariant()
$resolvedApprovalPath = [IO.Path]::GetFullPath($ApprovalPath)
$inputPath = '../data/bo_du_lieu_50_san_cau_long_da_nang_demo.csv'

if ($WriteApproval -cne $expectedWriteApproval) {
    throw 'NEW_DATABASE_APPLY_APPROVAL_REQUIRED'
}
if ($normalizedApprovalId -notmatch '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') {
    throw 'NEW_DATABASE_APPLY_APPROVAL_ID_INVALID'
}
if (-not (Test-Path -LiteralPath $resolvedApprovalPath -PathType Leaf)) {
    throw 'PRIVATE_APPROVAL_FILE_MISSING'
}

$approval = Get-Content -LiteralPath $resolvedApprovalPath -Raw | ConvertFrom-Json
if (
    $approval.version -ne 1 -or
    $approval.mode -ne 'SUBSET' -or
    $approval.dataset_sha256 -ne '2d032ef6e351ed6e874b1f06074b7609bb37b1b62cbc193c45c8c94d5ec52d08' -or
    $approval.subset_manifest_sha256 -ne '152178bdd41f00796beaa8d8cbad97c77570a0667a6ca22fb342ef80c806a4df' -or
    $approval.owner_user_id -ne '3' -or
    $approval.approved_demo_ids.Count -ne 43 -or
    $approval.approved_for_demo_import -ne $true -or
    $approval.owner_assignment_approved -ne $true -or
    $approval.owner_assignment_confirmation -ne 'I_APPROVE_OWNER_3_FOR_EXACT_43_DEMO_FACILITIES' -or
    $approval.database_apply_approved -ne $true -or
    ([string]$approval.database_apply_approval_id).Trim().ToLowerInvariant() -cne $normalizedApprovalId -or
    $approval.admin_activation_approved -ne $false -or
    $approval.approved_for_production_import -ne $false
) {
    throw 'NEW_PRIVATE_APPROVAL_PROVENANCE_INVALID'
}

$artifactPath = Join-Path $backendRoot ".booking-v3-demo\demo_facility_import_$normalizedApprovalId.json"
@($artifactPath, "$artifactPath.failed.json", "$artifactPath.result.json") | ForEach-Object {
    if (Test-Path -LiteralPath $_) { throw 'NEW_IMPORT_ARTIFACT_ALREADY_EXISTS' }
}

$sensitiveEnvironment = @(
    'NODE_ENV',
    'BOOKING_V3_DEMO_DATABASE_URL',
    'BOOKING_V3_DEMO_EXPECTED_DATABASE_OID',
    'BOOKING_V3_DEMO_TARGET_FINGERPRINT',
    'BOOKING_V3_DEMO_CATALOG_PHONE',
    'BOOKING_V3_DEMO_CATALOG_ZALO',
    'BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION',
    'BOOKING_V3_DEMO_FACILITY_IMPORT_CONFIRMATION',
    'BOOKING_V3_DEMO_FACILITY_IMPORT_NEW_APPROVAL',
    'BOOKING_V3_DEMO_FACILITY_IMPORT_OWNER_CONFIRMATION',
    'BOOKING_V3_DEMO_FACILITY_IMPORT_APPROVAL_ID'
)
$sensitiveEnvironment | ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }

$databasePassword = Read-Host 'booking_v3_demo_runner password' -AsSecureString
$demoPhone = Read-Host 'Controlled demo phone' -AsSecureString
$demoZalo = Read-Host 'Controlled demo Zalo' -AsSecureString
$databaseBstr = $phoneBstr = $zaloBstr = [IntPtr]::Zero

try {
    $databaseBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($databasePassword)
    $phoneBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($demoPhone)
    $zaloBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($demoZalo)
    $plainDatabasePassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($databaseBstr)
    $plainPhone = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($phoneBstr)
    $plainZalo = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($zaloBstr)
    $encodedPassword = [Uri]::EscapeDataString($plainDatabasePassword)

    $env:NODE_ENV = 'development'
    $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:${encodedPassword}@127.0.0.1:5432/booking_v3_demo"
    $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
    $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
    $env:BOOKING_V3_DEMO_CATALOG_PHONE = $plainPhone
    $env:BOOKING_V3_DEMO_CATALOG_ZALO = $plainZalo
    $env:BOOKING_V3_DEMO_CATALOG_CONTACT_CONFIRMATION = 'I_CONTROL_THIS_DEMO_CONTACT'

    npm.cmd run demo-facilities:readiness -- --input $inputPath --approval $resolvedApprovalPath
    if ($LASTEXITCODE -ne 0) { throw "FRESH_READINESS_BLOCKED_EXIT_$LASTEXITCODE" }

    # Write authorization exists only for the one apply process below. The
    # importer repeats readiness before recording the new intent.
    $env:BOOKING_V3_DEMO_FACILITY_IMPORT_CONFIRMATION = 'IMPORT_EXACT_DEMO_FACILITY_BATCH'
    $env:BOOKING_V3_DEMO_FACILITY_IMPORT_NEW_APPROVAL = $expectedWriteApproval
    $env:BOOKING_V3_DEMO_FACILITY_IMPORT_OWNER_CONFIRMATION = 'I_APPROVE_OWNER_3_FOR_EXACT_43_DEMO_FACILITIES'
    $env:BOOKING_V3_DEMO_FACILITY_IMPORT_APPROVAL_ID = $normalizedApprovalId

    npm.cmd run demo-facilities:apply -- --input $inputPath --approval $resolvedApprovalPath --artifact $artifactPath
    if ($LASTEXITCODE -ne 0) {
        throw "ONE_SHOT_APPLY_BLOCKED_OR_UNKNOWN_EXIT_$LASTEXITCODE`nDO_NOT_RETRY_APPLY; RUN_EXACT_READ_ONLY_RECONCILIATION"
    }

    Remove-Item Env:BOOKING_V3_DEMO_FACILITY_IMPORT_CONFIRMATION -ErrorAction SilentlyContinue
    Remove-Item Env:BOOKING_V3_DEMO_FACILITY_IMPORT_NEW_APPROVAL -ErrorAction SilentlyContinue
    Remove-Item Env:BOOKING_V3_DEMO_FACILITY_IMPORT_OWNER_CONFIRMATION -ErrorAction SilentlyContinue
    Remove-Item Env:BOOKING_V3_DEMO_FACILITY_IMPORT_APPROVAL_ID -ErrorAction SilentlyContinue

    npm.cmd run demo-facilities:verify -- --input $inputPath --approval $resolvedApprovalPath --artifact $artifactPath
    if ($LASTEXITCODE -ne 0) { throw "POST_IMPORT_VERIFICATION_BLOCKED_EXIT_$LASTEXITCODE" }
}
finally {
    $sensitiveEnvironment | ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    $plainDatabasePassword = $plainPhone = $plainZalo = $encodedPassword = $null
    if ($databaseBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($databaseBstr) }
    if ($phoneBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($phoneBstr) }
    if ($zaloBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($zaloBstr) }
    if ($databasePassword) { $databasePassword.Dispose() }
    if ($demoPhone) { $demoPhone.Dispose() }
    if ($demoZalo) { $demoZalo.Dispose() }
}

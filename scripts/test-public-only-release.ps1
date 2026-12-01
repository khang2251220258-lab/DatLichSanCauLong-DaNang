param(
    [Parameter(Mandatory = $true)][ValidatePattern('^https://[^/]+/api/v1$')][string]$ApiBaseUrl,
    [Parameter(Mandatory = $true)][ValidatePattern('^https://[^/]+$')][string]$FrontendOrigin,
    [Parameter(Mandatory = $true)][ValidateRange(1, 2147483647)][int]$DisallowedFacilityId,
    [Parameter(Mandatory = $true)][ValidateRange(1, 2147483647)][int]$DisallowedCourtId,
    [Parameter(Mandatory = $true)][ValidatePattern('^\d{4}-\d{2}-\d{2}$')][string]$AvailabilityDate
)

$ErrorActionPreference = 'Stop'

function Invoke-Probe {
    param([string]$Method, [string]$Uri, [hashtable]$Headers, [string]$Body)
    try {
        $arguments = @{ Method = $Method; Uri = $Uri; UseBasicParsing = $true; TimeoutSec = 20 }
        if ($null -ne $Headers) { $arguments.Headers = $Headers }
        if ($null -ne $Body) { $arguments.Body = $Body; $arguments.ContentType = 'application/json' }
        $response = Invoke-WebRequest @arguments
        return @{ Status = [int]$response.StatusCode; Body = [string]$response.Content; Headers = $response.Headers }
    }
    catch [System.Net.WebException] {
        $response = $_.Exception.Response
        if ($null -eq $response) { throw }
        $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
        try { $content = $reader.ReadToEnd() } finally { $reader.Dispose() }
        return @{ Status = [int]$response.StatusCode; Body = $content; Headers = $response.Headers }
    }
}

function Assert-Status([hashtable]$Result, [int]$Expected, [string]$Name) {
    if ($Result.Status -ne $Expected) { throw "PUBLIC_RELEASE_${Name}_HTTP_$($Result.Status)" }
}

$health = Invoke-Probe 'GET' "$ApiBaseUrl/health" $null $null
Assert-Status $health 200 'HEALTH_FAILED'
$ready = Invoke-Probe 'GET' "$ApiBaseUrl/ready" $null $null
Assert-Status $ready 200 'READY_FAILED'

$list = Invoke-Probe 'GET' "$ApiBaseUrl/facilities?page=1&page_size=20" @{ Origin = $FrontendOrigin } $null
Assert-Status $list 200 'FACILITY_LIST_FAILED'
$listJson = $list.Body | ConvertFrom-Json
if (@($listJson.data).Count -ne 0 -or [int]$listJson.meta.total -ne 0) { throw 'PUBLIC_RELEASE_ALLOWLIST_NOT_EMPTY' }
if ($list.Body -match '(?i)password|database_url|owner_id|token|secret') { throw 'PUBLIC_RELEASE_INTERNAL_METADATA_EXPOSED' }
if ([string]$list.Headers['Access-Control-Allow-Origin'] -ne $FrontendOrigin) { throw 'PUBLIC_RELEASE_CORS_ORIGIN_INVALID' }

$detail = Invoke-Probe 'GET' "$ApiBaseUrl/facilities/$DisallowedFacilityId" $null $null
Assert-Status $detail 404 'DISALLOWED_DETAIL_NOT_HIDDEN'
$availability = Invoke-Probe 'GET' "$ApiBaseUrl/courts/$DisallowedCourtId/availability?date=$AvailabilityDate" $null $null
Assert-Status $availability 404 'DISALLOWED_AVAILABILITY_NOT_HIDDEN'

$preflight = Invoke-Probe 'OPTIONS' "$ApiBaseUrl/facilities" @{
    Origin = $FrontendOrigin
    'Access-Control-Request-Method' = 'GET'
} $null
if ($preflight.Status -notin @(200, 204)) { throw 'PUBLIC_RELEASE_CORS_PREFLIGHT_FAILED' }
if ([string]$preflight.Headers['Access-Control-Allow-Origin'] -ne $FrontendOrigin) { throw 'PUBLIC_RELEASE_CORS_PREFLIGHT_ORIGIN_INVALID' }

foreach ($mutation in @(
    @{ Name = 'AUTH'; Uri = "$ApiBaseUrl/auth/login"; Body = '{}' },
    @{ Name = 'BOOKING'; Uri = "$ApiBaseUrl/bookings"; Body = '{}' },
    @{ Name = 'ADMIN'; Uri = "$ApiBaseUrl/admin/facilities/$DisallowedFacilityId/approve"; Body = '{}' }
)) {
    $result = Invoke-Probe 'POST' $mutation.Uri @{ Origin = $FrontendOrigin } $mutation.Body
    Assert-Status $result 404 "MUTATION_$($mutation.Name)_MOUNTED"
}

Write-Host 'PUBLIC-ONLY RELEASE SMOKE TEST: PASS'
Write-Host 'FACILITY LIST: 0 VERIFIED RECORDS'
Write-Host 'DISALLOWED DETAIL/AVAILABILITY: HIDDEN'
Write-Host 'MUTATION ROUTES: NOT MOUNTED'
Write-Host 'DATABASE WRITES: NONE BY THIS SCRIPT'

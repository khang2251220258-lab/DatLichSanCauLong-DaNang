param(
    [Parameter(Mandatory = $true)]
    [string]$OutputDirectory,
    [string]$BaselinePath = '.booking-v3-demo\booking_v3_demo_cc0bb34f-08fa-4e72-b5cb-86617a10ec92_post_confirm.json',
    [string]$SourceManifestPath = '.booking-v3-demo\demo_manual_38d55d3e-b8f7-481c-8924-4b50a92c1659.json'
)

$ErrorActionPreference = 'Stop'
$postgresBin = 'C:\Program Files\PostgreSQL\17\bin'
$pgDump = Join-Path $postgresBin 'pg_dump.exe'
$pgRestore = Join-Path $postgresBin 'pg_restore.exe'
$securePassword = $null
$passwordBstr = [IntPtr]::Zero
$plainPassword = $null
$encodedPassword = $null
$temporaryArchive = $null
$archivePath = $null
$tocPath = $null
$hashPath = $null

try {
    if (-not (Test-Path -LiteralPath $pgDump -PathType Leaf) -or -not (Test-Path -LiteralPath $pgRestore -PathType Leaf)) {
        throw 'BOOKING3_BACKUP_POSTGRESQL_17_TOOLS_MISSING'
    }
    $resolvedOutput = (Resolve-Path -LiteralPath $OutputDirectory -ErrorAction Stop).Path
    $securePassword = Read-Host 'booking_v3_demo_runner password' -AsSecureString
    $passwordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordBstr)
    $encodedPassword = [Uri]::EscapeDataString($plainPassword)

    $env:NODE_ENV = 'development'
    $env:BOOKING_V3_DEMO_DATABASE_URL = "postgresql://booking_v3_demo_runner:${encodedPassword}@127.0.0.1:5432/booking_v3_demo"
    $env:BOOKING_V3_DEMO_EXPECTED_DATABASE_OID = '17552'
    $env:BOOKING_V3_DEMO_TARGET_FINGERPRINT = '692edee3a38679452446790d'
    $env:BOOKING_V3_DEMO_BOOKING3_BASELINE_PATH = (Resolve-Path -LiteralPath $BaselinePath).Path
    $env:BOOKING_V3_DEMO_BOOKING3_SOURCE_MANIFEST_PATH = (Resolve-Path -LiteralPath $SourceManifestPath).Path

    npm.cmd run verify:booking-v3:demo-booking3
    if ($LASTEXITCODE -ne 0) { throw "BOOKING3_BACKUP_IDENTITY_PREFLIGHT_BLOCKED_EXIT_$LASTEXITCODE" }

    $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
    $runId = [Guid]::NewGuid().ToString('N')
    $baseName = "booking_v3_demo_${stamp}_${runId}"
    $temporaryArchive = Join-Path $resolvedOutput ".$baseName.partial.dump"
    $archivePath = Join-Path $resolvedOutput "$baseName.dump"
    $tocPath = Join-Path $resolvedOutput "$baseName.toc.txt"
    $hashPath = Join-Path $resolvedOutput "$baseName.sha256.txt"
    foreach ($path in @($temporaryArchive, $archivePath, $tocPath, $hashPath)) {
        if (Test-Path -LiteralPath $path) { throw 'BOOKING3_BACKUP_OUTPUT_COLLISION' }
    }

    $env:PGPASSWORD = $plainPassword
    & $pgDump --host=127.0.0.1 --port=5432 --username=booking_v3_demo_runner --dbname=booking_v3_demo `
        --format=custom --compress=9 --schema=public --no-owner --no-privileges --file=$temporaryArchive
    if ($LASTEXITCODE -ne 0) { throw "BOOKING3_BACKUP_PG_DUMP_FAILED_EXIT_$LASTEXITCODE" }
    $archive = Get-Item -LiteralPath $temporaryArchive
    if ($archive.Length -le 0) { throw 'BOOKING3_BACKUP_ARCHIVE_EMPTY' }

    $tocOutput = & $pgRestore --list $temporaryArchive 2>&1
    if ($LASTEXITCODE -ne 0) { throw "BOOKING3_BACKUP_PG_RESTORE_LIST_FAILED_EXIT_$LASTEXITCODE" }
    if (-not $tocOutput -or ($tocOutput -join "`n") -notmatch 'TABLE DATA public') {
        throw 'BOOKING3_BACKUP_TOC_APPLICATION_DATA_MISSING'
    }

    [IO.File]::WriteAllLines($tocPath, [string[]]$tocOutput, [Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $temporaryArchive -Destination $archivePath -ErrorAction Stop
    $temporaryArchive = $null
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archivePath).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($hashPath, "$hash  $([IO.Path]::GetFileName($archivePath))`n", [Text.UTF8Encoding]::new($false))

    Write-Host 'BOOKING V3 DEMO NATIVE BACKUP: PASS'
    Write-Host 'DATABASE IDENTITY: booking_v3_demo / OID 17552 / FINGERPRINT VERIFIED'
    Write-Host "ARCHIVE: $archivePath"
    Write-Host "ARCHIVE BYTES: $((Get-Item -LiteralPath $archivePath).Length)"
    Write-Host "SHA256: $hash"
    Write-Host "PG_RESTORE_LIST: PASS ($tocPath)"
    Write-Host 'BACKUP SCOPE: PUBLIC APPLICATION SCHEMA / SCHEMA + DATA'
    Write-Host 'RESTORE REHEARSAL: NOT PERFORMED'
    Write-Host 'DATABASE WRITES: NONE'
} finally {
    @('NODE_ENV','BOOKING_V3_DEMO_DATABASE_URL','BOOKING_V3_DEMO_EXPECTED_DATABASE_OID',
      'BOOKING_V3_DEMO_TARGET_FINGERPRINT','BOOKING_V3_DEMO_BOOKING3_BASELINE_PATH',
      'BOOKING_V3_DEMO_BOOKING3_SOURCE_MANIFEST_PATH','PGPASSWORD') |
      ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    $plainPassword = $encodedPassword = $null
    if ($passwordBstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr) }
    if ($securePassword) { $securePassword.Dispose() }
    if ($temporaryArchive -and (Test-Path -LiteralPath $temporaryArchive)) {
        Remove-Item -LiteralPath $temporaryArchive -Force -ErrorAction SilentlyContinue
    }
}

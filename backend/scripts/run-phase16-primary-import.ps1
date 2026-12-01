[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ImportPath,
    [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ApprovedSha256,
    [Parameter(Mandatory=$true)][ValidateSet('I_APPROVE_PHASE16_PRIMARY_IMPORT_50_FACILITIES_173_COURTS')]
    [string]$Approval
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$vault = 'C:\path\to\local-backups\phase14-sancaulong'
$file = Get-Item -LiteralPath $ImportPath
foreach ($item in @((Get-Item -LiteralPath 'C:\path\to\local-backups'), (Get-Item -LiteralPath $vault), $file)) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'PHASE16_IMPORT_REPARSE_POINT' }
}
if ($file.PSIsContainer -or $file.DirectoryName -ine $vault -or
    $file.Name -cnotmatch '^phase16-primary-import-[a-f0-9]{32}\.psql$') { throw 'PHASE16_IMPORT_PATH_REJECTED' }

$psql = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$target = "host=db.bbjziuzimhvqqxzmsenq.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full sslrootcert='C:/path/to/project/prod-ca-2021 (2).crt' connect_timeout=12"
$saved = @{}
$changedEncoding = $false
# Prevent replacement or modification between review hash validation and psql reading the file.
$stream = [IO.File]::Open($file.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
try {
    if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $ApprovedSha256) { throw 'PHASE16_IMPORT_HASH_MISMATCH' }
    $stream.Position = 0
    $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::UTF8, $true, 1024, $true)
    try {
        if ($reader.ReadLine() -cne '-- PHASE16_PRIMARY_IMPORT_WITH_50_COVERS_V1') {
            throw 'PHASE16_IMPORT_COVER_PACKAGE_REQUIRED'
        }
    } finally { $reader.Dispose() }
    foreach ($variable in @(Get-ChildItem Env: | Where-Object Name -match '^PG[A-Z_]+$')) {
        $saved[$variable.Name] = $variable.Value
        Remove-Item -LiteralPath "Env:$($variable.Name)"
    }
    $env:PGCLIENTENCODING = 'UTF8'
    $changedEncoding = $true
    $ErrorActionPreference = 'Continue'
    $output = @(& $psql -X -W -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d $target -f $file.FullName 2>&1)
    $result = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($result -ne 0) {
        $sqlstates = @($output | ForEach-Object {
            if ([string]$_ -match '\b(?:ERROR|FATAL):\s+([0-9A-Z]{5}):') { $Matches[1] }
        } | Select-Object -Unique)
        throw "PHASE16_IMPORT_BLOCKED_INSPECT_SCOPE exit=$result sqlstate=$($sqlstates -join ',')"
    }
    [pscustomobject]@{ status='IMPORT_COMMITTED'; sha256=$ApprovedSha256.ToLowerInvariant()
        facilities=50; courts=173; priceRules=50; covers=50; facilityState='DRAFT' } | ConvertTo-Json -Compress
} finally {
    $stream.Dispose()
    if ($changedEncoding) { Remove-Item Env:PGCLIENTENCODING -ErrorAction SilentlyContinue }
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
}

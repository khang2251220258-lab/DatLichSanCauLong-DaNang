[CmdletBinding()]
param(
    [string]$PgBin = 'C:\Program Files\PostgreSQL\17\bin'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$archive = 'C:\path\to\local-backups\phase14-sancaulong\sancaulong-phase14-20261127-224800.dump'
$pins = @(
    @{ Path = $archive; Bytes = 546100; Sha256 = '30AEBA0039805EBFA7A692E56499AAB2FDD2DA364A11014EDD7E149BC2D187E3' }
    @{ Path = "$archive.toc"; Bytes = 69255; Sha256 = '75A014B1832C9ED5A018A7A6C12D41AD12097FFDBA1AB57910838C300D2E8BAE' }
)

foreach ($pin in $pins) {
    $file = Get-Item -LiteralPath $pin.Path
    if ($file.Length -ne $pin.Bytes -or
        (Get-FileHash -LiteralPath $pin.Path -Algorithm SHA256).Hash -cne $pin.Sha256) {
        throw 'PHASE14_BACKUP_PIN_MISMATCH'
    }
}

$restore = Join-Path $PgBin 'pg_restore.exe'
$version = & $restore --version 2>$null
if ($LASTEXITCODE -ne 0 -or $version -notmatch '^pg_restore \(PostgreSQL\) 17\.11(?:\s|$)') {
    throw 'PHASE14_PG_RESTORE_VERSION_MISMATCH'
}

# No database argument: pg_restore reads only the local archive index.
$entries = @(& $restore --list -- $archive 2>$null)
if ($LASTEXITCODE -ne 0) {
    throw 'PHASE14_ARCHIVE_TOC_UNREADABLE'
}

$publicTables = @($entries -match '^\d+;\s+\d+\s+\d+\s+TABLE public\s')
if ($publicTables.Count -ne 26 -or
    @($publicTables -match '\s_prisma_migrations\s').Count -ne 1) {
    throw 'PHASE14_ARCHIVE_PUBLIC_TABLE_INVENTORY_MISMATCH'
}

[pscustomobject]@{
    stage = 'phase14-backup-offline'
    status = 'PASS'
    pinnedFiles = 2
    applicationTablesInToc = 25
    prismaLedgerInToc = $true
} | ConvertTo-Json -Compress

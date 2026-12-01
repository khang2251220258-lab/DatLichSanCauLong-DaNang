[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$BundleDirectory,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$EvidenceSha256,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$MetadataSha256
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$bundle = Get-Item -LiteralPath $BundleDirectory
if (!$bundle.PSIsContainer -or ($bundle.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'PHASE11B_BUNDLE_DIRECTORY_INVALID'
}

function Get-BundleFile([string]$Name) {
    if ($Name -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]*$') { throw 'PHASE11B_BUNDLE_FILENAME_INVALID' }
    $file = Get-Item -LiteralPath (Join-Path $bundle.FullName $Name)
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'PHASE11B_BUNDLE_FILE_INVALID'
    }
    $file
}

$evidenceFile = Get-BundleFile 'm3.evidence.json'
if ((Get-FileHash -LiteralPath $evidenceFile.FullName).Hash -ine $EvidenceSha256) {
    throw 'PHASE11B_EVIDENCE_HASH_MISMATCH'
}
$evidence = Get-Content -LiteralPath $evidenceFile.FullName -Raw | ConvertFrom-Json
$archive = Get-BundleFile $evidence.archive_file
$toc = Get-BundleFile $evidence.toc_file
$metadata = Get-BundleFile $evidence.metadata_file
if ((Get-FileHash -LiteralPath $metadata.FullName).Hash -ine $MetadataSha256) {
    throw 'PHASE11B_BACKUP_METADATA_HASH_MISMATCH'
}
if ($archive.Length -ne $evidence.archive_bytes -or
    (Get-FileHash -LiteralPath $archive.FullName).Hash -ine $evidence.archive_sha256 -or
    (Get-FileHash -LiteralPath $toc.FullName).Hash -ine $evidence.toc_sha256) {
    throw 'PHASE11B_BACKUP_PAYLOAD_MISMATCH'
}
[pscustomobject]@{status='PASS'; verification='LOCAL_ARCHIVE_AND_TOC_ONLY'}

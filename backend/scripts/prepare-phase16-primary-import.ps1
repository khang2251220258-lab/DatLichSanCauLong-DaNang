[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ApprovedInputs,
    [Parameter(Mandatory=$true)][string]$ImageEvidence,
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ImageEvidenceSha256
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$vault = 'C:\path\to\local-backups\phase14-sancaulong'
foreach ($directory in @('C:\path\to\local-backups', $vault)) {
    if ((Get-Item -LiteralPath $directory).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'PHASE16_IMPORT_VAULT_REJECTED' }
}
$inputs = Get-Content -LiteralPath $ApprovedInputs -Raw -Encoding UTF8 | ConvertFrom-Json
$evidencePath = (Resolve-Path -LiteralPath $ImageEvidence).Path
if ((Get-FileHash -LiteralPath $evidencePath -Algorithm SHA256).Hash -ne $ImageEvidenceSha256) {
    throw 'PHASE16_PRIMARY_IMAGE_EVIDENCE_HASH_MISMATCH'
}
if ($inputs.PSObject.Properties['contacts']) { throw 'PHASE16_IMPORT_CONTACTS_MUST_BE_ENTERED_LOCALLY' }
$savedEncoding = $OutputEncoding
$contacts = @{}
function Read-DemoContact([string]$Prompt) {
    $secret = Read-Host -Prompt $Prompt -AsSecureString
    $pointer = [IntPtr]::Zero
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        $secret.Dispose()
    }
}
try {
    foreach ($ownerId in @('298','299','639')) {
        $contacts[$ownerId] = @{
            phone = Read-DemoContact "Owner $ownerId approved phone"
            zalo = Read-DemoContact "Owner $ownerId approved Zalo (Enter to omit)"
        }
        if (-not $contacts[$ownerId].zalo) { $contacts[$ownerId].zalo = $null }
    }
    $inputs | Add-Member -NotePropertyName contacts -NotePropertyValue $contacts
    $outputPath = Join-Path $vault ('phase16-primary-import-' + [guid]::NewGuid().ToString('N') + '.psql')
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    $inputs | ConvertTo-Json -Depth 8 -Compress | node (Join-Path $PSScriptRoot 'prepare-phase16-primary-import.js') '-' $outputPath $evidencePath $ImageEvidenceSha256.ToLowerInvariant()
    if ($LASTEXITCODE -ne 0) { throw 'PHASE16_IMPORT_PACKAGE_BLOCKED' }
    Write-Output $outputPath
} finally {
    $inputs = $null
    $contacts.Clear()
    $OutputEncoding = $savedEncoding
}

[CmdletBinding()]
param(
    [string]$CaPath = 'C:\path\to\project\prod-ca-2021 (2).crt',
    [string]$MigrationDir = 'E:\BOOKING_REHEARSAL\booking-phase14-f71ab79f71934082bd7d905475935911\prisma-rehearsal-BqISMU\migrations',
    [string]$ReviewPath,
    [ValidatePattern('^[a-f0-9]{64}$')]
    [string]$ReviewSha256,
    [switch]$OfflineCheck,
    [switch]$CatalogDiagnostics,
    [switch]$DataFingerprint
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$secret = $null
$secretPtr = [IntPtr]::Zero
$encoded = $null
$secretBytes = $null
$process = $null
$launched = $false
$exitCode = 1
try {
    if ([bool]$ReviewPath -ne [bool]$ReviewSha256) { throw 'PHASE15_REVIEW_INPUT_INCOMPLETE' }
    $node = (Get-Command node.exe -CommandType Application).Source
    $runner = Join-Path $PSScriptRoot 'phase15-hosted-preflight.js'
    $runnerSha256 = (Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash.ToLowerInvariant()
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $node
    $info.Arguments = '"' + $runner + '"'
    if ($OfflineCheck) { $info.Arguments += ' --offline' }
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.EnvironmentVariables.Clear()
    foreach ($name in @('SystemRoot','WINDIR','PATH','TEMP','TMP','USERPROFILE')) {
        $value = [Environment]::GetEnvironmentVariable($name, 'Process')
        if ($value) { $info.EnvironmentVariables[$name] = $value }
    }
    $info.EnvironmentVariables['PHASE15_CA_PATH'] = (Resolve-Path -LiteralPath $CaPath).Path
    $info.EnvironmentVariables['PHASE15_MIGRATIONS'] = (Resolve-Path -LiteralPath $MigrationDir).Path
    if ($CatalogDiagnostics) { $info.EnvironmentVariables['PHASE15_CATALOG_DIAGNOSTICS'] = '1' }
    if ($DataFingerprint) { $info.EnvironmentVariables['PHASE15_DATA_FINGERPRINT'] = '1' }
    if ($ReviewPath) {
        $info.EnvironmentVariables['PHASE15_REVIEW_PATH'] = (Resolve-Path -LiteralPath $ReviewPath).Path
        $info.EnvironmentVariables['PHASE15_REVIEW_SHA256'] = $ReviewSha256
    }
    if (-not $OfflineCheck) {
        $backupIntegrity = 'NOT_VERIFIED'
        try {
            $backup = & (Join-Path $PSScriptRoot 'check-phase14-backup.ps1')
            if (($backup | ConvertFrom-Json).status -eq 'PASS') { $backupIntegrity = 'PINNED_FILES_MATCH' }
        } catch {
            $backupIntegrity = 'NOT_VERIFIED'
        }
        [pscustomobject]@{
            stage = 'backup'
            integrity = $backupIntegrity
            freshness = 'NOT_VERIFIED_FOR_MAINTENANCE_WINDOW'
        } | ConvertTo-Json -Compress
        $secret = Read-Host 'Mat khau cua role production_auditor tren sanCauLong' -AsSecureString
        if ($secret.Length -eq 0) { throw 'PHASE15_PASSWORD_REQUIRED' }
        $secretPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        $secretBytes = [Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPtr))
        $encoded = [Convert]::ToBase64String($secretBytes)
    }

    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $info
    $launched = $process.Start()
    if (-not $launched) { throw 'PHASE15_PROCESS_START_FAILED' }
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    try {
        if ($encoded) { $process.StandardInput.WriteLine($encoded) }
    } finally {
        $process.StandardInput.Close()
        $encoded = $null
        if ($secretBytes) { [Array]::Clear($secretBytes, 0, $secretBytes.Length) }
        if ($secretPtr -ne [IntPtr]::Zero) {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPtr)
            $secretPtr = [IntPtr]::Zero
        }
        if ($secret) { $secret.Dispose(); $secret = $null }
    }
    if (-not $process.WaitForExit(150000)) { throw 'PHASE15_PROCESS_TIMEOUT' }
    $result = $stdout.GetAwaiter().GetResult() | ConvertFrom-Json
    $null = $stderr.GetAwaiter().GetResult()
    if ($result.projectRef -ne 'bbjziuzimhvqqxzmsenq' -or $result.approvedForHosted -ne $false) {
        throw 'PHASE15_RESULT_INVALID'
    }
    if ($result.scriptSha256 -cne $runnerSha256) { throw 'PHASE15_SCRIPT_VERSION_MISMATCH' }
    $result | ConvertTo-Json -Compress -Depth 8
    $exitCode = $process.ExitCode
    if ($DataFingerprint -and -not $OfflineCheck -and $exitCode -eq 0) {
        $reference = Join-Path $PSScriptRoot '..\..\docs\plans\phase15-maintenance-restore-fingerprint.json'
        if ((Get-FileHash -LiteralPath $reference).Hash.ToLowerInvariant() -cne 'e5d11f79f063b84e98389879117699dd0ed9db84b3dce24577d1eeaa6a4d15f3') {
            throw 'PHASE15_RESTORE_FINGERPRINT_PIN_MISMATCH'
        }
        $expected = (Get-Content -Raw -LiteralPath $reference | ConvertFrom-Json).dataFingerprint
        $actual = @($result.dataFingerprint)
        $expectedKeys = @($expected | ForEach-Object { "$($_.kind)|$($_.name)|$($_.digest)" })
        $actualKeys = @($actual | ForEach-Object { "$($_.kind)|$($_.name)|$($_.digest)" })
        $delta = @(Compare-Object $expectedKeys $actualKeys -CaseSensitive)
        $matched = $actual.Count -eq 47 -and $delta.Count -eq 0
        [pscustomobject]@{ stage='maintenance-state-comparison'; matched=$matched; entries=$actual.Count;
            freshnessRequiresContinuousFreeze=$true; approvedForHosted=$false } | ConvertTo-Json -Compress
        if (-not $matched) { $exitCode = 2 }
    }
} catch {
    $exitCode = 1
    $code = 'PHASE15_WRAPPER_FAILED'
    if ($_.Exception.Message -cmatch '^PHASE15_[A-Z_]+$') { $code = $_.Exception.Message }
    [pscustomobject]@{ stage='wrapper'; status='BLOCKED'; code=$code; approvedForHosted=$false } | ConvertTo-Json -Compress
} finally {
    if ($secretBytes) { [Array]::Clear($secretBytes, 0, $secretBytes.Length) }
    if ($secretPtr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPtr) }
    if ($secret) { $secret.Dispose() }
    if ($process) {
        if ($launched -and -not $process.HasExited) { $process.Kill() }
        $process.Dispose()
    }
}
exit $exitCode

param(
  [ValidateSet('Preflight', 'ApplyBaseline', 'ApplyV3')]
  [string]$Mode = 'Preflight',
  [string]$ConfirmApply = ''
)

$ErrorActionPreference = 'Stop'
$expectedConfirmation = 'I_APPROVE_BOOKING_V3_REHEARSAL_WRITES'
$backendRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$prismaExe = Join-Path $backendRoot 'node_modules\.bin\prisma.cmd'
$temporaryRoot = $null

function Assert-Configured([bool]$RequireApproval) {
  $required = @(
    'BOOKING_V3_REHEARSAL_DATABASE_URL',
    'BOOKING_V3_REHEARSAL_EXPECTED_HOST',
    'BOOKING_V3_REHEARSAL_EXPECTED_DATABASE',
    'BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID',
    'BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT'
  )
  foreach ($name in $required) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name, 'Process'))) {
      throw "BOOKING_V3_REHEARSAL_CONFIGURATION_MISSING:$name"
    }
  }
  if ($RequireApproval) {
    if ($env:BOOKING_V3_REHEARSAL_CONFIRM -ne $expectedConfirmation -or $ConfirmApply -ne $expectedConfirmation) {
      throw 'BOOKING_V3_REHEARSAL_APPROVAL_REQUIRED'
    }
    if ($env:BOOKING_V3_REHEARSAL_EXPECTED_HOST -notin @('127.0.0.1', 'localhost')) {
      throw 'BOOKING_V3_REHEARSAL_REMOTE_APPLY_NOT_SUPPORTED'
    }
    if ($Mode -eq 'ApplyV3' -and $env:BOOKING_V3_MIGRATION_COORDINATOR -ne 'DIRECT_CONTACT_V1') {
      throw 'BOOKING_V3_MIGRATION_COORDINATOR_REQUIRED'
    }
  }
}

function Invoke-Checked([string]$File, [string[]]$Arguments) {
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { throw "PROCESS_FAILED:$LASTEXITCODE" }
}

try {
  Push-Location $backendRoot
  Assert-Configured ($Mode -ne 'Preflight')
  Invoke-Checked 'node.exe' @('scripts/check-booking-v3-rehearsal.js')
  if ($Mode -eq 'Preflight') {
    Write-Output 'BOOKING V3 REHEARSAL RUNNER: PREFLIGHT PASS'
    exit 0
  }

  if (-not (Test-Path -LiteralPath $prismaExe -PathType Leaf)) { throw 'PRISMA_CLI_NOT_FOUND' }
  $temporaryRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("booking-v3-rehearsal-" + [guid]::NewGuid().ToString('N'))
  $temporaryPrisma = Join-Path $temporaryRoot 'prisma'
  New-Item -ItemType Directory -Path (Join-Path $temporaryPrisma 'migrations') | Out-Null
  Copy-Item -LiteralPath (Join-Path $backendRoot 'prisma\schema.prisma') -Destination (Join-Path $temporaryPrisma 'schema.prisma')

  $baseline = @('20260922000000_init','20261015000000_booking_v2_foundation','20261017000000_recurring_booking_foundation')
  $v3 = @(
    '20261027000000_booking_v3_reconciliation',
    '20261028000000_booking_v3_vietqr_notification',
    '20261029000000_booking_v3_notification_events',
    '20261030000000_booking_v3_direct_contact'
  )
  $selected = if ($Mode -eq 'ApplyBaseline') { $baseline } else { $baseline + $v3 }
  foreach ($migration in $selected) {
    $source = Join-Path $backendRoot "prisma\migrations\$migration"
    if (-not (Test-Path -LiteralPath (Join-Path $source 'migration.sql') -PathType Leaf)) { throw "MIGRATION_SOURCE_MISSING:$migration" }
    Copy-Item -LiteralPath $source -Destination (Join-Path $temporaryPrisma 'migrations') -Recurse
  }

  $configPath = Join-Path $temporaryRoot 'prisma.config.js'
  $schemaPath = (Join-Path $temporaryPrisma 'schema.prisma').Replace('\','/')
  $config = @"
import { defineConfig } from '$($backendRoot.Replace('\','/'))/node_modules/prisma/config.js';
const url = process.env.BOOKING_V3_REHEARSAL_DATABASE_URL;
if (!url) throw new Error('BOOKING_V3_REHEARSAL_CREDENTIAL_MISSING');
export default defineConfig({ schema: '$schemaPath', datasource: { url } });
"@
  [System.IO.File]::WriteAllText($configPath, $config, [System.Text.UTF8Encoding]::new($false))

  # Recheck identity and the complete pre-migration contract immediately before mutation.
  Invoke-Checked 'node.exe' @('scripts/check-booking-v3-rehearsal.js')
  if ($Mode -eq 'ApplyV3') {
    Invoke-Checked 'node.exe' @('scripts/verify-booking-v3-direct-premigration.js')
  }
  Invoke-Checked $prismaExe @('migrate','deploy','--config',$configPath)
  Invoke-Checked 'node.exe' @('scripts/check-booking-v3-rehearsal.js')
  if ($Mode -eq 'ApplyV3') {
    Invoke-Checked 'node.exe' @('scripts/verify-booking-v3-migrated-fixtures.js')
  }
  Write-Output "BOOKING V3 REHEARSAL RUNNER: $Mode PASS"
} finally {
  if ($temporaryRoot -and (Test-Path -LiteralPath $temporaryRoot)) {
    $resolvedTemp = [System.IO.Path]::GetFullPath($temporaryRoot)
    $systemTemp = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
    if (-not $resolvedTemp.StartsWith($systemTemp, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw 'TEMPORARY_PATH_GUARD_FAILED'
    }
    Remove-Item -LiteralPath $resolvedTemp -Recurse -Force
  }
  Pop-Location -ErrorAction SilentlyContinue
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:DIRECT_URL -ErrorAction SilentlyContinue
}

[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$approval = 'I_APPROVE_SANCAULONG_RESET_TEST_PASSWORDS_297_298_299_637_638_639'
Write-Host 'sanCauLong / bbjziuzimhvqqxzmsenq / postgres / booking_runtime'
Write-Host 'Reset website passwords, revoke sessions and invalidate reset links for users 297, 298, 299, 637, 638, 639.'
Write-Host "Approval phrase: $approval"
if ((Read-Host 'Type the approval phrase to continue') -cne $approval) { throw 'PHASE16_RESET_APPROVAL_REQUIRED' }

function Read-ConsoleSecret([string]$Prompt) {
    $secret = Read-Host $Prompt -AsSecureString
    $pointer = [IntPtr]::Zero
    try {
        if (!$secret.Length) { throw 'PHASE16_RESET_SECRET_REQUIRED' }
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        $secret.Dispose()
    }
}

$inputData = @{ approval = $approval; databasePassword = $null; passwords = @{} }
$bytes = $null
$process = $null
$started = $false
$password = $null
try {
    $inputData.databasePassword = Read-ConsoleSecret 'Existing booking_runtime database password'
    foreach ($id in @('297','298','299','637','638','639')) {
        $password = Read-ConsoleSecret "New website password for user $id"
        if (![string]::Equals($password, (Read-ConsoleSecret "Confirm website password for user $id"), [StringComparison]::Ordinal)) {
            throw "PHASE16_RESET_PASSWORD_CONFIRMATION_MISMATCH: $id"
        }
        $inputData.passwords[$id] = $password
        $password = $null
    }
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = (Get-Command node.exe -CommandType Application).Source
    $info.Arguments = '"' + (Join-Path $PSScriptRoot 'phase16-reset-test-passwords.js') + '"'
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    foreach ($name in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','PGOPTIONS','PGSERVICE','PGSERVICEFILE')) {
        $info.EnvironmentVariables.Remove($name)
    }
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $info
    $bytes = [Text.Encoding]::UTF8.GetBytes(($inputData | ConvertTo-Json -Compress))
    $inputData.Clear()
    $started = $process.Start()
    if (!$started) { throw 'PHASE16_RESET_PROCESS_START_FAILED' }
    try {
        $process.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
    } finally {
        [Array]::Clear($bytes, 0, $bytes.Length)
        $process.StandardInput.Close()
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw 'PHASE16_RESET_BLOCKED_SEE_DIAGNOSTIC' }
} finally {
    $password = $null
    $inputData.Clear()
    if ($bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
    if ($process) { $process.Dispose() }
}

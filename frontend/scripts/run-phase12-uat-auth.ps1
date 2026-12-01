param([switch]$CheckInput)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$labels = 'CUSTOMER_01','CUSTOMER_02','OWNER_01','OWNER_02','ADMIN','PG'
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = (Get-Command node.exe -ErrorAction Stop).Source
$start.UseShellExecute = $false
$start.WorkingDirectory = $PSScriptRoot
$start.Arguments = 'phase12-uat-auth.mjs'
if ($CheckInput) { $start.Arguments += ' --check-input' }
$start.EnvironmentVariables.Remove('NODE_OPTIONS')
try {
    foreach ($label in $labels) {
        $key = 'PHASE12_UAT_' + $label
        if ($CheckInput) {
            $start.EnvironmentVariables[$key] = 'offline-placeholder'
            continue
        }
        $secret = Read-Host "Existing UAT password for $label" -AsSecureString
        $ptr = [IntPtr]::Zero
        try {
            $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
            $start.EnvironmentVariables[$key] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        } finally {
            if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
            $secret.Dispose()
        }
    }
    $child = [Diagnostics.Process]::Start($start)
    try { $child.WaitForExit(); $code = $child.ExitCode } finally { $child.Dispose() }
} finally {
    foreach ($label in $labels) { $start.EnvironmentVariables.Remove('PHASE12_UAT_' + $label) }
}
exit $code

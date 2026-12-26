#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet('install', 'start', 'open', 'status', 'check', 'stop', 'show-access')]
    [string] $Action = 'open',
    [string] $DataHome = (Join-Path $env:LOCALAPPDATA 'MuriArc-Web-Preview'),
    [ValidateRange(1024, 65535)] [int] $Port = 8787,
    [ValidateRange(1024, 65535)] [int] $DbPort = 55487,
    [string] $PgBin,
    [switch] $Demo,
    [switch] $DownloadPostgres,
    [switch] $SecureCookie
)

$ErrorActionPreference = 'Stop'
$program = $null
if (Get-Command uv.exe -ErrorAction SilentlyContinue) {
    $candidate = & uv.exe python find '>=3.12' --offline 2>$null
    if ($LASTEXITCODE -eq 0 -and $candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        $program = $candidate
    }
}
if (-not $program) {
    $candidate = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -notlike '*\WindowsApps\*' } | Select-Object -First 1
    if (-not $candidate) { throw 'Install Python 3.12 or newer first.' }
    $program = $candidate.Source
}
$controller = Join-Path $PSScriptRoot 'native_web.py'
$arguments = @('-B', $controller, $Action.ToLowerInvariant(), '--home', $DataHome)
if ($Action -eq 'install') {
    $arguments += @('--port', $Port, '--db-port', $DbPort)
    if ($Demo) { $arguments += '--demo' }
    if ($SecureCookie) { $arguments += '--secure-cookie' }
    if ($PgBin) { $arguments += @('--pg-bin', $PgBin) }
    if ($DownloadPostgres) { $arguments += '--download-postgres' }
} elseif ($Demo -or $DownloadPostgres -or $PgBin -or $SecureCookie -or
    $PSBoundParameters.ContainsKey('Port') -or $PSBoundParameters.ContainsKey('DbPort')) {
    throw 'Only the install action accepts installation options.'
}
& $program @arguments
exit $LASTEXITCODE

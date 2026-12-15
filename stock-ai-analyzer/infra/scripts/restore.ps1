<#
.SYNOPSIS
    Restores a backup made by backup.ps1 (P14-03).

.DESCRIPTION
    -Mode Check (default): restores into a throw-away database `restore_check` on the same server,
    compares the exact row count of every table with the live database, then drops it. The live
    data is never touched. Run this after any change to backup.ps1, and once a month.

    -Mode Live: replaces the app's database with the backup (pg_restore --clean) and puts
    storage/ back. Stop the app first:  docker compose stop backend horizon scheduler frontend
    It needs -Force, because it overwrites everything written since the backup.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File infra/scripts/restore.ps1
    powershell -ExecutionPolicy Bypass -File infra/scripts/restore.ps1 -Archive C:\Backups\stock-ai-analyzer\stock-ai-2026-12-15_2230.7z
    powershell -ExecutionPolicy Bypass -File infra/scripts/restore.ps1 -Mode Live -Archive <file> -Force
#>
param(
    [string]$Archive,
    [string]$BackupDir = 'C:\Backups\stock-ai-analyzer',
    [ValidateSet('Check', 'Live')]
    [string]$Mode = 'Check',
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot\..\.."
Set-Location $root
$sevenZip = 'C:\Program Files\7-Zip\7z.exe'

if (-not $Archive) {
    $latest = Get-ChildItem $BackupDir -Filter 'stock-ai-*.7z' | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) { throw "No backups found in $BackupDir" }
    $Archive = $latest.FullName
}
if ($Mode -eq 'Live' -and -not $Force) { throw 'Live restore overwrites the database. Add -Force if you mean it.' }

$key = (Get-Content (Join-Path $env:USERPROFILE '.stock-ai-backup-key') -Raw).Trim()
$work = Join-Path $env:TEMP ('stock-ai-restore-' + (Get-Date -Format 'yyyyMMddHHmmss'))
Write-Output "Restoring from $Archive ($Mode)"

function Invoke-Psql([string]$database, [string]$sql) {
    # SQL goes in on stdin: PowerShell 5.1 mangles double quotes inside native arguments.
    $out = $sql | docker compose exec -T postgres sh -c "psql -U `$POSTGRES_USER -d $database -v ON_ERROR_STOP=1 -At"
    if ($LASTEXITCODE -ne 0) { throw "psql failed on $database" }
    return $out
}

# Exact count(*) per table, built as one SQL query from the catalogue.
$countSql = "select string_agg(format('select %L || chr(9) || count(*) from public.%I', tablename, tablename), ' union all ' order by tablename) from pg_tables where schemaname = 'public'"
function Get-RowCounts([string]$database) {
    $query = Invoke-Psql $database $countSql
    $map = @{}
    foreach ($line in (Invoke-Psql $database $query)) {
        $parts = $line -split "`t"
        $map[$parts[0]] = [long]$parts[1]
    }
    return $map
}

try {
    & $sevenZip x "-p$key" "-o$work" $Archive -y | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not open the archive (wrong key or damaged file).' }
    docker compose cp (Join-Path $work 'database.dump') postgres:/tmp/restore.dump | Out-Null

    if ($Mode -eq 'Check') {
        Invoke-Psql 'postgres' 'drop database if exists restore_check' | Out-Null
        Invoke-Psql 'postgres' 'create database restore_check' | Out-Null
        docker compose exec -T postgres sh -c 'pg_restore -U $POSTGRES_USER -d restore_check --no-owner -j 2 /tmp/restore.dump'
        if ($LASTEXITCODE -ne 0) { throw 'pg_restore reported errors.' }

        $restored = Get-RowCounts 'restore_check'
        $live = Get-RowCounts '$POSTGRES_DB'
        $rows = foreach ($table in ($live.Keys + $restored.Keys | Sort-Object -Unique)) {
            [pscustomobject]@{
                Table    = $table
                Live     = $live[$table]
                Restored = $restored[$table]
                Note     = if ($live[$table] -eq $restored[$table]) { 'same' } else { 'differs' }
            }
        }
        $rows | Format-Table -AutoSize | Out-String -Width 200 | Write-Output
        $missing = @($rows | Where-Object { $null -eq $_.Restored })
        $empty = @($rows | Where-Object { $_.Live -gt 0 -and $_.Restored -eq 0 })
        Write-Output ("{0} tables, {1} identical, {2} differ (rows written since the backup are normal)." -f
            $rows.Count, @($rows | Where-Object Note -eq 'same').Count, @($rows | Where-Object Note -eq 'differs').Count)
        Invoke-Psql 'postgres' 'drop database restore_check' | Out-Null
        if ($missing.Count -gt 0 -or $empty.Count -gt 0) { throw 'RESTORE CHECK FAILED: tables missing or empty in the backup.' }
        Write-Output 'RESTORE CHECK PASSED'
    }
    else {
        docker compose exec -T postgres sh -c 'pg_restore -U $POSTGRES_USER -d $POSTGRES_DB --clean --if-exists --no-owner /tmp/restore.dump'
        if ($LASTEXITCODE -ne 0) { throw 'pg_restore reported errors.' }
        Copy-Item -Recurse -Force -Path (Join-Path $work 'storage\*') -Destination (Join-Path $root 'storage')
        Write-Output 'Live restore done. Start the app: docker compose up -d'
    }
}
finally {
    docker compose exec -T postgres rm -f /tmp/restore.dump 2>$null | Out-Null
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}

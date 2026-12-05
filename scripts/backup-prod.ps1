param([string]$PostgresBin='C:\Program Files\PostgreSQL\17\bin')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try{
 node (Join-Path $PSScriptRoot 'release-backup.mjs') backup --postgres-bin $PostgresBin
 if($LASTEXITCODE -ne 0){throw '正式数据库备份失败，未生成可用备份。'}
}finally{Pop-Location}

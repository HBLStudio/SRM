param([string]$PostgresBin='C:\Program Files\PostgreSQL\17\bin',[string]$BackupFile='')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try{
 $arguments=@((Join-Path $PSScriptRoot 'release-backup.mjs'),'restore','--postgres-bin',$PostgresBin)
 if($BackupFile){$arguments+=@('--backup-file',$BackupFile)}
 node @arguments
 if($LASTEXITCODE -ne 0){throw '备份恢复演练未通过，请核对本次唯一临时库与错误。'}
}finally{Pop-Location}

param([string]$PostgresBin='C:\Program Files\PostgreSQL\17\bin')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try{
 if(-not (Test-Path -LiteralPath (Join-Path $PostgresBin 'initdb.exe'))){throw '请安装PostgreSQL 17，或通过PostgresBin指定现有安装目录。'}
 New-Item -ItemType Directory -Path '.local' -Force | Out-Null
 if(-not (Test-Path -LiteralPath '.env')){
  node scripts/setup-env.mjs
  if($LASTEXITCODE -ne 0){throw '本地环境配置未完成。'}
 }
 $clusterPath=Join-Path $projectRoot '.local\pgdata'
 $passwordLine=Get-Content -LiteralPath '.env' | Where-Object {$_ -match '^DATABASE_URL='} | Select-Object -First 1
 $databaseUri=[Uri]($passwordLine -replace '^DATABASE_URL=','')
 if($databaseUri.Host -ne '127.0.0.1' -or $databaseUri.Port -ne 55439 -or $databaseUri.AbsolutePath -ne '/supplier_dev'){throw '此初始化脚本仅支持本项目本机55439隔离库，不操作其他数据库。'}
 $dbPassword=[Uri]::UnescapeDataString(($databaseUri.UserInfo -split ':',2)[1])
 if(-not (Test-Path -LiteralPath (Join-Path $clusterPath 'PG_VERSION'))){
  if(Test-Path -LiteralPath $clusterPath){throw '数据库目录已存在但未完成初始化，请核对目录，脚本不会删除或覆盖。'}
  $passwordFile=Join-Path $projectRoot '.local\initial-db-password.txt'
  [IO.File]::WriteAllText($passwordFile,$dbPassword)
  try{& (Join-Path $PostgresBin 'initdb.exe') -D $clusterPath -U supplier_app --pwfile=$passwordFile --auth-host=scram-sha-256 --auth-local=scram-sha-256 --encoding=UTF8 --locale=C -T pg_catalog.simple;if($LASTEXITCODE -ne 0){throw '独立数据库初始化失败。'}}finally{Remove-Item -LiteralPath $passwordFile -Force}
  Add-Content -LiteralPath (Join-Path $clusterPath 'postgresql.conf') -Value "`ntimezone = 'Asia/Shanghai'`nlisten_addresses = '127.0.0.1'`nport = 55439"
 }
 & (Join-Path $PSScriptRoot 'db-control.ps1') start -PostgresBin $PostgresBin
 $previousPgPassword=$env:PGPASSWORD
 try{
  $env:PGPASSWORD=$dbPassword
  $existing=& (Join-Path $PostgresBin 'psql.exe') -h 127.0.0.1 -p 55439 -U supplier_app -d postgres -At -c "SELECT 1 FROM pg_database WHERE datname='supplier_dev'"
  if($LASTEXITCODE -ne 0){throw '独立数据库连接失败。'}
  if($existing -ne '1'){& (Join-Path $PostgresBin 'createdb.exe') -h 127.0.0.1 -p 55439 -U supplier_app supplier_dev;if($LASTEXITCODE -ne 0){throw '业务数据库创建失败。'}}
 }finally{$env:PGPASSWORD=$previousPgPassword}
 $previousDatabaseUrl=$env:DATABASE_URL
 try{
  $env:DATABASE_URL=$databaseUri.AbsoluteUri
  npm run db:migrate
  if($LASTEXITCODE -ne 0){throw '业务数据库初始化未完成。'}
 }finally{$env:DATABASE_URL=$previousDatabaseUrl}
 Write-Output '本地环境准备完成。可运行 npm run demo:seed 和 npm run dev。'
}finally{Pop-Location}

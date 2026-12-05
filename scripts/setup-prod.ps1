param(
 [string]$PostgresBin='C:\Program Files\PostgreSQL\17\bin',
 [Parameter(Mandatory=$true)][string]$Origin,
 [Parameter(Mandatory=$true)][string]$InitialSuperadminName,
 [int]$Port=4317
)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try{
 if(-not $Origin.StartsWith('https://')){throw '正式环境入口必须为 HTTPS 地址。'}
 if(-not $InitialSuperadminName.Trim() -or $InitialSuperadminName -match '[\r\n"#]'){throw '请填写有效的初始超级管理员姓名。'}
 & (Join-Path $PSScriptRoot 'db-control.ps1') start -PostgresBin $PostgresBin

 $devEnvPath=Join-Path $projectRoot '.env'
 $prodEnvPath=Join-Path $projectRoot '.env.production'

 function Parse-EnvFile([string]$path){
  $map=@{}
  if(Test-Path -LiteralPath $path){
   foreach($line in Get-Content -LiteralPath $path){
    $trimmed=$line.Trim()
    if(-not $trimmed -or $trimmed.StartsWith('#')){continue}
    $idx=$trimmed.IndexOf('=')
    if($idx -gt 0){$map[$trimmed.Substring(0,$idx)]=$trimmed.Substring($idx+1)}
   }
  }
  return $map
 }

 $devMap=Parse-EnvFile $devEnvPath
 if(-not (Test-Path -LiteralPath $prodEnvPath)){
  if(-not $devMap['DATABASE_URL']){throw '未找到本机数据库基础连接信息，请先完成基础数据库初始化。'}
  $devUri=[Uri]$devMap['DATABASE_URL']
  $userInfo=$devUri.UserInfo
  $prodDbUrl="postgresql://$userInfo@127.0.0.1:55439/supplier_prod"
  $bytes=New-Object byte[] 32
  $rng=[System.Security.Cryptography.RandomNumberGenerator]::Create()
  try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
  $pushSecret=([BitConverter]::ToString($bytes) -replace '-','').ToLowerInvariant()
  $feishuId=$devMap['FEISHU_APP_ID']
  $feishuSecret=$devMap['FEISHU_APP_SECRET']
  $redirect="$Origin/api/auth/feishu/callback"
  $lines=@(
   'APP_ENV=production',
   'HOST=127.0.0.1',
   "PORT=$Port",
   "APP_ORIGIN=$Origin",
   ('INITIAL_SUPERADMIN_NAME="' + $InitialSuperadminName.Trim() + '"'),
   "DATABASE_URL=$prodDbUrl",
   "AIBJ_PUSH_SECRET=$pushSecret",
   "AIBJ_KEY_ID=prod-$([guid]::NewGuid().ToString('N'))",
   'AIBJ_SOURCE_ENV=正式',
   'AIBJ_DATA_SCOPE=正式业务',
   'SESSION_HOURS=12',
   "FEISHU_APP_ID=$feishuId",
   "FEISHU_APP_SECRET=$feishuSecret",
   "FEISHU_REDIRECT_URI=$redirect"
  )
  [IO.File]::WriteAllText($prodEnvPath,($lines -join "`n")+"`n",[System.Text.UTF8Encoding]::new($false))
  Write-Output '已生成独立正式配置文件 .env.production（不纳入版本控制）。'
 }

 $prodMap=Parse-EnvFile $prodEnvPath
 $prodUri=[Uri]$prodMap['DATABASE_URL']
 if($prodUri.Host -ne '127.0.0.1' -or $prodUri.Port -ne 55439 -or $prodUri.AbsolutePath -ne '/supplier_prod'){
  throw '正式初始化脚本仅操作本机独立正式库 supplier_prod，不会影响 supplier_dev。'
 }
 $dbPassword=[Uri]::UnescapeDataString(($prodUri.UserInfo -split ':',2)[1])
 $previousPgPassword=$env:PGPASSWORD
 try{
  $env:PGPASSWORD=$dbPassword
  $existing=& (Join-Path $PostgresBin 'psql.exe') -h 127.0.0.1 -p 55439 -U supplier_app -d postgres -At -c "SELECT 1 FROM pg_database WHERE datname='supplier_prod'"
  if($LASTEXITCODE -ne 0){throw '数据库连接失败。'}
  if($existing -ne '1'){
   & (Join-Path $PostgresBin 'createdb.exe') -h 127.0.0.1 -p 55439 -U supplier_app supplier_prod
   if($LASTEXITCODE -ne 0){throw '正式业务数据库 supplier_prod 创建失败。'}
   Write-Output '已创建独立正式业务数据库 supplier_prod。'
  }else{
   Write-Output '独立正式业务数据库 supplier_prod 已存在，保留既有数据。'
  }
 }finally{
  $env:PGPASSWORD=$previousPgPassword
 }

 node node_modules/tsx/dist/cli.mjs scripts/bootstrap-prod.ts
 if($LASTEXITCODE -ne 0){throw '正式库迁移与超级管理员初始化未完成。'}
 Write-Output '正式数据库与超级管理员就绪。'
}finally{
 Pop-Location
}

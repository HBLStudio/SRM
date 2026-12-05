param([ValidateSet('start','stop','status','recover','arm','disarm')][string]$Action='start',[string]$PostgresBin='C:\Program Files\PostgreSQL\17\bin',[ValidateRange(1024,65535)][int]$Port=55439)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$clusterPath=Join-Path $projectRoot '.local\pgdata'
if (-not (Test-Path -LiteralPath (Join-Path $clusterPath 'PG_VERSION'))) { throw '本项目的独立数据库尚未初始化，请先运行 scripts/setup-local.ps1。' }
$pgCtl=Join-Path $PostgresBin 'pg_ctl.exe'
$pgIsReady=Join-Path $PostgresBin 'pg_isready.exe'
if($Action -eq 'status'){ & $pgCtl -D $clusterPath status; exit $LASTEXITCODE }
if($Port -ne 55439){
 $testPrefix=Join-Path ([IO.Path]::GetFullPath([IO.Path]::GetTempPath())) 'supplier-watch-test-'
 if(-not $projectRoot.StartsWith($testPrefix,[StringComparison]::OrdinalIgnoreCase)){throw '非默认端口仅用于独立临时目录中的恢复验收。'}
}
$armedFile=Join-Path $projectRoot '.local\prod-watch.armed'
$sha=[Security.Cryptography.SHA256]::Create()
try{$hash=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($clusterPath.ToLowerInvariant()))).Replace('-','')}
finally{$sha.Dispose()}
$mutex=New-Object Threading.Mutex($false, "Global\SupplierCollabDb-$hash")
$held=$false
function Assert-DatabasePort{
 $pidFile=Get-Content -LiteralPath (Join-Path $clusterPath 'postmaster.pid') -TotalCount 4
 if($pidFile.Count -lt 4 -or [int]$pidFile[3] -ne $Port){throw '本项目数据库端口与预期不一致，不会改动正在运行的数据库。'}
}
try{
 try{$held=$mutex.WaitOne(45000)}catch [Threading.AbandonedMutexException]{$held=$true}
 if(-not $held){throw '另一个数据库维护操作尚未结束。'}
 if($Action -eq 'arm'){[IO.File]::WriteAllText($armedFile,'enabled');exit 0}
 if($Action -eq 'disarm'){if(Test-Path -LiteralPath $armedFile){Remove-Item -LiteralPath $armedFile -ErrorAction Stop};exit 0}
 $armed=Test-Path -LiteralPath $armedFile
 if($Action -eq 'recover' -and -not $armed){exit 10}
 if($Action -eq 'stop'){
  if($armed){throw '请先暂停正式数据库巡检，再停库维护。'}
  & $pgCtl -D $clusterPath -m fast -w -t 35 stop
  exit $LASTEXITCODE
 }
 & $pgCtl -D $clusterPath status *> $null
 $status=$LASTEXITCODE
 if($status -eq 0){
  Assert-DatabasePort
  exit 0
 }
 if($status -ne 3){throw '无法确认本项目数据库已停止，不执行启动。'}
 $portProbe=New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback,$Port)
 try{$portProbe.ExclusiveAddressUse=$true;$portProbe.Start()}
 catch{throw '本项目数据库端口不可用，不会停止或接管其他服务。'}
 finally{$portProbe.Stop()}
 $starter=Start-Process -FilePath $pgCtl -ArgumentList @('-D',('"'+$clusterPath+'"'),'-l',('"'+(Join-Path $projectRoot '.local\postgres.log')+'"'),'-o',('"-p '+$Port+' -h 127.0.0.1"'),'-w','-t','35','start') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $projectRoot '.local\pg-start.log') -RedirectStandardError (Join-Path $projectRoot '.local\pg-start-error.log') -PassThru
 if(-not $starter.WaitForExit(40000)){throw '数据库启动未完成，请检查 .local 中的启动日志。'}
 & $pgCtl -D $clusterPath status *> $null
 if($LASTEXITCODE -ne 0){throw '数据库启动未完成，请检查 .local 中的启动日志。'}
 Assert-DatabasePort
 & $pgIsReady -h 127.0.0.1 -p $Port -t 3 *> $null
 if($LASTEXITCODE -ne 0){throw '数据库尚未接受连接，请检查 .local 中的启动日志。'}
 if($Action -eq 'recover'){exit 11}
 Write-Output '本项目数据库已启动。'
}finally{
 if($held){$mutex.ReleaseMutex()}
 $mutex.Dispose()
}

param(
 [ValidateSet('install','preflight','run','start','stop','restart','status')][string]$Action='status',
 [string]$TaskName='SupplierCollabProd'
)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$nodeExe=(Get-Command node -ErrorAction Stop).Source
$wscriptExe=Join-Path $env:SystemRoot 'System32\wscript.exe'
$hiddenScript=Join-Path $PSScriptRoot 'run-hidden.vbs'
$identity=[System.Security.Principal.WindowsIdentity]::GetCurrent()
$principalId=$identity.User.Value
$startScript=Join-Path $PSScriptRoot 'start-prod.mjs'
function Test-CurrentIdentity([string]$userId){
 if($userId -eq $principalId){return $true}
 try{
  $account=New-Object System.Security.Principal.NTAccount($userId)
  return $account.Translate([System.Security.Principal.SecurityIdentifier]).Value -eq $principalId
 }catch{return $false}
}
function Assert-Task([string]$name,[string]$arguments){
 $task=Get-ScheduledTask -TaskName $name -ErrorAction Stop
 if($task.TaskPath -ne '\' -or -not (Test-CurrentIdentity $task.Principal.UserId) -or $task.Principal.RunLevel -ne 'Limited' -or $task.Principal.LogonType -ne 'Interactive'){throw "计划任务身份或权限配置不符：$name"}
 if(@($task.Actions).Count -ne 1 -or $task.Actions[0].Execute -ne $wscriptExe -or $task.Actions[0].Arguments -ne $arguments -or $task.Actions[0].WorkingDirectory -ne $projectRoot){throw "计划任务命令不符：$name"}
 if($task.State -eq 'Disabled' -or $task.Settings.MultipleInstances -ne 'IgnoreNew' -or $task.Settings.RestartCount -lt 3){throw "计划任务启用、重试或并发配置不符：$name"}
 if($task.Settings.ExecutionTimeLimit -ne 'PT0S'){throw '正式服务任务必须允许无限运行时间'}
 $triggers=@($task.Triggers);if($triggers.Count -ne 1 -or $triggers[0].CimClass.CimClassName -ne 'MSFT_TaskLogonTrigger' -or -not (Test-CurrentIdentity $triggers[0].UserId)){throw 'Logon trigger must target current user'}
 return $task
}
$runArgs='"'+$hiddenScript+'" "'+$nodeExe+'" "'+$startScript+'"'
function Wait-Idle{
 $limit=(Get-Date).AddSeconds(15)
 while((Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop).State -in @('Running','Queued')){
  if((Get-Date) -ge $limit){throw 'Original service task is still running'}
  Start-Sleep -Milliseconds 200
 }
}
Push-Location -LiteralPath $projectRoot
try{
 switch($Action){
  'install'{
   # Normal current-user interactive tasks only. Any denied registration stops here.
   $existing=Get-ScheduledTask -ErrorAction Stop | Where-Object {$_.TaskName -eq $TaskName}
   if($existing){throw "计划任务已存在，请先核实其归属与配置，不自动覆盖：$TaskName"}
   $principal=New-ScheduledTaskPrincipal -UserId $principalId -LogonType Interactive -RunLevel Limited
   $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
   $runAction=New-ScheduledTaskAction -Execute $wscriptExe -Argument $runArgs -WorkingDirectory $projectRoot
   $logon=New-ScheduledTaskTrigger -AtLogOn -User $principalId
   Register-ScheduledTask -TaskName $TaskName -Action $runAction -Trigger $logon -Principal $principal -Settings $settings -Description 'Supplier collaboration production current-user logon service' -ErrorAction Stop | Out-Null
   try{Assert-Task $TaskName $runArgs | Out-Null}catch{Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop;throw}
   Write-Output '已注册当前用户低权限登录服务任务。'
  }
  'preflight'{Assert-Task $TaskName $runArgs | Out-Null;Write-Output '计划任务身份、命令与重试配置预检通过。'}
  'run'{Assert-Task $TaskName $runArgs | Out-Null;$owner=Get-Content -LiteralPath (Join-Path $projectRoot '.local/releases/operation.lock/owner.json') -Raw -Encoding UTF8 | ConvertFrom-Json;if(-not $env:PROD_OPERATION_OWNER -or $owner.owner -ne $env:PROD_OPERATION_OWNER){throw 'Operation owner mismatch'};Wait-Idle;Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop}
  {$_ -in @('start','stop','restart')}{
   $env:PROD_TASK_NAME=$TaskName
   node (Join-Path $PSScriptRoot 'daemon-service.mjs') $Action
   if($LASTEXITCODE -ne 0){throw 'Service operation failed'}
  }
  'status'{node (Join-Path $PSScriptRoot 'daemon-control.mjs') status;if($LASTEXITCODE -ne 0){throw '服务状态读取失败'}}
 }
}finally{Pop-Location}

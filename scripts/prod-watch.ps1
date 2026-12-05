param([ValidateSet('install','preflight','resume','pause','status')][string]$Action='status')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$nodeExe=(Get-Command node -ErrorAction Stop).Source
$wscriptExe=Join-Path $env:SystemRoot 'System32\wscript.exe'
$hiddenScript=Join-Path $PSScriptRoot 'run-hidden.vbs'
$watchScript=Join-Path $PSScriptRoot 'prod-watch.mjs'
$dbControl=Join-Path $PSScriptRoot 'db-control.ps1'
$taskName='SupplierCollabProdWatch'
$principalId=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$arguments='"'+$hiddenScript+'" "'+$nodeExe+'" "'+$watchScript+'"'
$marker=Join-Path $projectRoot '.local\prod-watch.armed'
$statusFile=Join-Path $projectRoot '.local\prod-watch-status.json'
function Test-CurrentIdentity([string]$userId){
 if($userId -eq $principalId){return $true}
 try{return (New-Object Security.Principal.NTAccount($userId)).Translate([Security.Principal.SecurityIdentifier]).Value -eq $principalId}catch{return $false}
}
function Assert-WatchTask{
 $task=Get-ScheduledTask -TaskName $taskName -TaskPath '\'
 if(-not (Test-CurrentIdentity $task.Principal.UserId) -or $task.Principal.LogonType -ne 'Interactive' -or $task.Principal.RunLevel -ne 'Limited'){throw '巡检任务身份或权限不符。'}
 if(@($task.Actions).Count -ne 1 -or $task.Actions[0].Execute -ne $wscriptExe -or $task.Actions[0].Arguments -ne $arguments -or $task.Actions[0].WorkingDirectory -ne $projectRoot){throw '巡检任务命令不符。'}
 $triggers=@($task.Triggers)
 if($triggers.Count -ne 1 -or -not $triggers[0].Enabled -or $triggers[0].CimClass.CimClassName -ne 'MSFT_TaskTimeTrigger' -or $triggers[0].Repetition.Interval -ne 'PT1M' -or $triggers[0].EndBoundary -or $triggers[0].Repetition.Duration){throw '巡检任务必须无截止日期地每分钟执行。'}
 if($task.State -eq 'Disabled' -or $task.Settings.MultipleInstances -ne 'IgnoreNew' -or $task.Settings.ExecutionTimeLimit -ne 'PT3M' -or -not $task.Settings.StartWhenAvailable){throw '巡检任务启用、并发或超时配置不符。'}
 return $task
}
function Set-Recovery([string]$mode){
 & $dbControl $mode
 if($LASTEXITCODE -ne 0){throw '数据库巡检恢复开关未更新。'}
}
switch($Action){
 'install'{
  if(Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue){throw '巡检任务已存在，不会覆盖。'}
  if(Test-Path -LiteralPath $marker){throw '存在未核实的恢复启用标记，不会注册任务。'}
  $principal=New-ScheduledTaskPrincipal -UserId $principalId -LogonType Interactive -RunLevel Limited
  $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 3) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $runAction=New-ScheduledTaskAction -Execute $wscriptExe -Argument $arguments -WorkingDirectory $projectRoot
  $trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $runAction -Trigger $trigger -Principal $principal -Settings $settings -Description 'Checks the project database and service availability as the existing user' | Out-Null
  try{Assert-WatchTask | Out-Null}catch{Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false;throw}
  Write-Output '巡检任务已注册，自动恢复尚未启用。'
 }
 'preflight'{Assert-WatchTask | Out-Null;Write-Output '巡检任务身份与一分钟执行配置核验通过。'}
 'resume'{
  Assert-WatchTask | Out-Null
  Set-Recovery 'arm'
  try{Start-ScheduledTask -TaskName $taskName -TaskPath '\'}catch{Set-Recovery 'disarm';throw}
  Write-Output '已启用数据库自动恢复；用状态命令核对首轮结果。'
 }
 'pause'{Set-Recovery 'disarm';Write-Output '已暂停数据库自动恢复。'}
 'status'{
  $task=Assert-WatchTask
  $info=Get-ScheduledTaskInfo -InputObject $task
  if(-not (Test-Path -LiteralPath $marker)){Write-Output '自动恢复未启用或已暂停。';break}
  if(-not (Test-Path -LiteralPath $statusFile)){throw '尚未取得巡检结果。'}
  $snapshot=Get-Content -LiteralPath $statusFile -Raw -Encoding UTF8 | ConvertFrom-Json
  $checkedAt=[DateTimeOffset]::Parse($snapshot.checkedAt)
  $age=[DateTimeOffset]::UtcNow-$checkedAt
  if($checkedAt.UtcDateTime -lt (Get-Item -LiteralPath $marker).LastWriteTimeUtc){throw '本次启用后尚未完成首轮巡检。'}
  $snapshot | ConvertTo-Json -Depth 6
  if($age.TotalMinutes -gt 4 -or $age.TotalSeconds -lt 0 -or ($task.State -ne 'Running' -and $info.LastTaskResult -ne 0)){throw '巡检结果已过期或最近一次巡检任务未正常完成。'}
  if($snapshot.alerts.Count -gt 0){throw '巡检仍有未解除的告警。'}
 }
}

param([string]$TaskName='SupplierCollabProd')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try{
 $env:PROD_TASK_NAME=$TaskName
 node (Join-Path $PSScriptRoot 'release-controller.mjs') rollback
 if($LASTEXITCODE -ne 0){throw '回滚步骤未完成，请核对错误及原版本恢复结果。'}
}finally{Pop-Location}

param(
 [string]$TaskName='SupplierCollabProd',
 [switch]$SkipCheck,
 [switch]$PrepareOnly
)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try{
 $env:PROD_TASK_NAME=$TaskName
 $operation=if($PrepareOnly){'prepare'}else{'release'}
 $arguments=@((Join-Path $PSScriptRoot 'release-controller.mjs'),$operation)
 if($SkipCheck){$arguments+='--skip-check'}
 node @arguments
 if($LASTEXITCODE -ne 0){throw '发布步骤未完成，请核对错误及旧版本恢复结果。'}
}finally{Pop-Location}

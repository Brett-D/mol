<#
.SYNOPSIS
  Creates (or updates) MOL's Azure resources: resource group, App Service (B1 Linux), storage account.
.DESCRIPTION
  Billable: a new B1 plan costs about US$13/month; storage costs a few cents per GB per month.
  Run `az login` first. Use -ExistingPlanId to share an App Service plan you already pay for.
.EXAMPLE
  ./scripts/azure/deploy-infra.ps1 -ResourceGroup rg-mol -Location westus2 -PublicUrl https://mol.brettsbox.com
#>
param(
  [string]$ResourceGroup = 'rg-mol',
  [string]$Location = 'westus2',
  [string]$AppName = 'mol-brettsbox',
  [string]$ExistingPlanId = '',
  [string]$PublicUrl = 'https://mol.brettsbox.com',
  [string]$AdminSetupCode = '',
  [switch]$Yes
)
$ErrorActionPreference = 'Stop'

$sub = az account show --query '{name:name,id:id}' -o json | ConvertFrom-Json
Write-Host "Subscription: $($sub.name) ($($sub.id))"
if (-not $AdminSetupCode) {
  $bytes = [byte[]]::new(9); [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
  $AdminSetupCode = [Convert]::ToBase64String($bytes).Replace('+', 'x').Replace('/', 'y')
}
Write-Host "Resource group: $ResourceGroup ($Location)"
Write-Host ($ExistingPlanId ? "App Service plan: existing $ExistingPlanId" : 'App Service plan: NEW B1 Linux (~US$13/month)')
if (-not $Yes) {
  $answer = Read-Host 'This creates billable Azure resources. Type yes to continue'
  if ($answer -ne 'yes') { Write-Host 'Cancelled.'; exit 1 }
}

# Reuse an existing group as-is (its own region doesn't matter; resources take -Location).
if ((az group exists --name $ResourceGroup) -ne 'true') {
  az group create --name $ResourceGroup --location $Location -o none
  if ($LASTEXITCODE) { throw 'Could not create the resource group.' }
}
$params = @{
  location = @{ value = $Location }
  publicUrl = @{ value = $PublicUrl }
  adminSetupCode = @{ value = $AdminSetupCode }
  existingPlanId = @{ value = $ExistingPlanId }
}
if ($AppName) { $params.appName = @{ value = $AppName } }
$paramFile = New-TemporaryFile
@{ '$schema' = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#'; contentVersion = '1.0.0.0'; parameters = $params } |
  ConvertTo-Json -Depth 5 | Set-Content $paramFile
try {
  $out = az deployment group create --resource-group $ResourceGroup --name mol-infra `
    --template-file "$PSScriptRoot/../../infra/main.bicep" --parameters "@$paramFile" `
    --query properties.outputs -o json | ConvertFrom-Json
} finally {
  Remove-Item $paramFile -Force
}

Write-Host ''
Write-Host "Web app:            $($out.appName.value)  (https://$($out.defaultHostName.value))"
Write-Host "Storage:            $($out.storageAccountUrl.value)"
Write-Host "Admin setup code:   $AdminSetupCode   <- the first person to sign up with this becomes admin"
Write-Host ''
Write-Host 'DNS records for the custom domain (add them at your DNS host):'
$host_ = ([Uri]$PublicUrl).Host
$label = $host_.Split('.')[0]
Write-Host "  CNAME  $label        -> $($out.defaultHostName.value)"
Write-Host "  TXT    asuid.$label  -> $($out.customDomainVerificationId.value)"
Write-Host ''
Write-Host "Next: ./scripts/azure/setup-oidc.ps1 -ResourceGroup $ResourceGroup -AppName $($out.appName.value)"

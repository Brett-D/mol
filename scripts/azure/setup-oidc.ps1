<#
.SYNOPSIS
  Lets GitHub Actions deploy MOL to Azure with OpenID Connect (no stored passwords).
.DESCRIPTION
  Creates an Entra app registration + service principal with a federated credential for
  the "production" environment of the GitHub repo, grants it Website Contributor on the
  web app only, and stores the IDs as GitHub secrets/variables with the gh CLI.
  Not billable. Needs `az login` and `gh auth login`.
#>
param(
  [Parameter(Mandatory)][string]$AppName,
  [string]$ResourceGroup = 'rg-mol',
  [string]$Repo = 'Brett-D/mol',
  [string]$Environment = 'production',
  [string]$DisplayName = 'mol-github-deploy',
  [switch]$Yes
)
$ErrorActionPreference = 'Stop'

$sub = az account show --query '{id:id,tenantId:tenantId,name:name}' -o json | ConvertFrom-Json
$siteId = az webapp show -g $ResourceGroup -n $AppName --query id -o tsv
Write-Host "Will create Entra app '$DisplayName' trusted by $Repo (environment: $Environment)"
Write-Host "and give it Website Contributor on $siteId"
if (-not $Yes) {
  $answer = Read-Host 'Type yes to continue'
  if ($answer -ne 'yes') { Write-Host 'Cancelled.'; exit 1 }
}

$appId = az ad app list --display-name $DisplayName --query '[0].appId' -o tsv
if (-not $appId) { $appId = az ad app create --display-name $DisplayName --query appId -o tsv }
$spId = az ad sp list --filter "appId eq '$appId'" --query '[0].id' -o tsv
if (-not $spId) { $spId = az ad sp create --id $appId --query id -o tsv }

$subject = "repo:${Repo}:environment:$Environment"
$existing = az ad app federated-credential list --id $appId --query "[?subject=='$subject'].name" -o tsv
if (-not $existing) {
  $cred = @{ name = "github-$Environment"; issuer = 'https://token.actions.githubusercontent.com'; subject = $subject; audiences = @('api://AzureADTokenExchange') } | ConvertTo-Json -Compress
  $tmp = New-TemporaryFile
  Set-Content $tmp $cred
  az ad app federated-credential create --id $appId --parameters "@$tmp" -o none
  Remove-Item $tmp
}

az role assignment create --assignee-object-id $spId --assignee-principal-type ServicePrincipal `
  --role 'Website Contributor' --scope $siteId -o none

gh api --method PUT "repos/$Repo/environments/$Environment" --silent
gh secret set AZURE_CLIENT_ID --repo $Repo --env $Environment --body $appId
gh secret set AZURE_TENANT_ID --repo $Repo --env $Environment --body $sub.tenantId
gh secret set AZURE_SUBSCRIPTION_ID --repo $Repo --env $Environment --body $sub.id
gh variable set AZURE_WEBAPP_NAME --repo $Repo --body $AppName

Write-Host "Done. Pushing to main now deploys to https://$AppName.azurewebsites.net"

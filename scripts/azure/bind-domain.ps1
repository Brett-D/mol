<#
.SYNOPSIS
  Binds the custom domain (e.g. mol.brettsbox.com) with a free App Service managed certificate.
.DESCRIPTION
  First add these DNS records at your DNS host (deploy-infra.ps1 prints the exact values):
    CNAME  mol        -> <app>.azurewebsites.net
    TXT    asuid.mol  -> <customDomainVerificationId>
  Then run this script. Managed certificates are free and renew automatically.
#>
param(
  [Parameter(Mandatory)][string]$AppName,
  [string]$ResourceGroup = 'rg-mol',
  [string]$Hostname = 'mol.brettsbox.com',
  [switch]$Yes
)
$ErrorActionPreference = 'Stop'

$verify = az webapp show -g $ResourceGroup -n $AppName --query customDomainVerificationId -o tsv
$label = $Hostname.Split('.')[0]
Write-Host "Checking DNS for $Hostname ..."
$cname = (Resolve-DnsName $Hostname -Type CNAME -ErrorAction SilentlyContinue | Where-Object Type -eq 'CNAME').NameHost
$txt = (Resolve-DnsName "asuid.$Hostname" -Type TXT -ErrorAction SilentlyContinue).Strings
if ($cname -notlike "$AppName.azurewebsites.net*") { Write-Warning "CNAME $label should point to $AppName.azurewebsites.net (found: $cname)" }
if ($txt -notcontains $verify) { Write-Warning "TXT asuid.$label should be $verify (found: $txt)" }
if (-not $Yes) {
  $answer = Read-Host "Bind $Hostname to $AppName with a free managed certificate? Type yes to continue"
  if ($answer -ne 'yes') { Write-Host 'Cancelled.'; exit 1 }
}

az webapp config hostname add -g $ResourceGroup --webapp-name $AppName --hostname $Hostname -o none
$thumb = az webapp config ssl create -g $ResourceGroup -n $AppName --hostname $Hostname --query thumbprint -o tsv
az webapp config ssl bind -g $ResourceGroup -n $AppName --certificate-thumbprint $thumb --ssl-type SNI -o none
Write-Host "https://$Hostname is live."

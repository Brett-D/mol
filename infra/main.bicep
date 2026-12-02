// MOL Instant Messenger: Azure App Service (Linux, B1, always on) + Blob Storage for encrypted files.
// Deploy with scripts/azure/deploy-infra.ps1 (it asks before creating anything).

@description('Azure region.')
param location string = resourceGroup().location

@description('Web app name (becomes <name>.azurewebsites.net).')
param appName string = 'mol-${uniqueString(resourceGroup().id)}'

@description('Resource ID of an existing Linux App Service plan to share. Leave empty to create a new B1 plan.')
param existingPlanId string = ''

@description('Name for a new plan (only used when existingPlanId is empty).')
param planName string = 'plan-mol'

@description('Storage account name for encrypted files and nightly database backups.')
@maxLength(24)
param storageName string = 'molfiles${uniqueString(resourceGroup().id)}'

@description('Public address people use, e.g. https://mol.brettsbox.com')
param publicUrl string

@description('One-time code that lets the first person to sign up become the admin.')
@secure()
param adminSetupCode string

var createPlan = empty(existingPlanId)
var blobContributorRole = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = if (createPlan) {
  name: planName
  location: location
  kind: 'linux'
  sku: {
    name: 'B1'
    tier: 'Basic'
  }
  properties: {
    reserved: true
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    accessTier: 'Hot'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    cors: {
      // Browsers upload/download ciphertext directly with short-lived SAS URLs.
      corsRules: [
        {
          allowedOrigins: [
            publicUrl
            'https://${appName}.azurewebsites.net'
          ]
          allowedMethods: [
            'GET'
            'PUT'
            'HEAD'
            'OPTIONS'
          ]
          allowedHeaders: [
            '*'
          ]
          exposedHeaders: [
            '*'
          ]
          maxAgeInSeconds: 3600
        }
      ]
    }
    deleteRetentionPolicy: {
      enabled: true
      days: 7
    }
  }
}

resource filesContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'files'
  properties: {
    publicAccess: 'None'
  }
}

resource backupsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'backups'
  properties: {
    publicAccess: 'None'
  }
}

resource site 'Microsoft.Web/sites@2023-12-01' = {
  name: appName
  location: location
  kind: 'app,linux'
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    serverFarmId: createPlan ? plan.id : existingPlanId
    httpsOnly: true
    clientAffinityEnabled: false
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      appCommandLine: 'node server.mjs'
      alwaysOn: true
      webSocketsEnabled: true
      http20Enabled: true
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      healthCheckPath: '/api/health'
      appSettings: [
        { name: 'NODE_ENV', value: 'production' }
        // App Service's front end is the one proxy in front of the app.
        { name: 'TRUST_PROXY', value: '1' }
        { name: 'DATA_DIR', value: '/home/data' }
        { name: 'PUBLIC_URL', value: publicUrl }
        { name: 'STORAGE_ACCOUNT_URL', value: storage.properties.primaryEndpoints.blob }
        { name: 'ADMIN_SETUP_CODE', value: adminSetupCode }
        { name: 'WEBSITES_ENABLE_APP_SERVICE_STORAGE', value: 'true' }
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
        { name: 'WEBSITE_RUN_FROM_PACKAGE', value: '1' }
      ]
    }
  }
}

resource blobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, site.id, blobContributorRole)
  properties: {
    principalId: site.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobContributorRole)
  }
}

output appName string = site.name
output defaultHostName string = site.properties.defaultHostName
output customDomainVerificationId string = site.properties.customDomainVerificationId
output storageAccountUrl string = storage.properties.primaryEndpoints.blob

# Run in an elevated PowerShell on the IIS server, after: npm ci && npm run build
# Requires NSSM (https://nssm.cc) on the PATH. Edit the values below first.
$app   = "C:\apps\bazm-fundraiser"
$node  = "C:\Program Files\nodejs\node.exe"
$token = "PUT-A-LONG-RANDOM-STRING-HERE"

nssm install BazmFundraiser $node "server\index.js"
nssm set BazmFundraiser AppDirectory $app
nssm set BazmFundraiser AppEnvironmentExtra "HOST=127.0.0.1" "PORT=3001" "ADMIN_TOKEN=$token" "DB_PATH=$app\data\fundraiser.db" "BANK_ACCOUNT_NAME=Bazm-e-Ahlebait of WA Inc." "BANK_BSB=" "BANK_ACCOUNT_NUMBER="
nssm set BazmFundraiser Start SERVICE_AUTO_START
nssm set BazmFundraiser AppStdout "$app\data\service.log"
nssm set BazmFundraiser AppStderr "$app\data\service.log"
New-Item -ItemType Directory -Force "$app\data" | Out-Null
nssm start BazmFundraiser

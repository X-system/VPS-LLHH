param([Parameter(Mandatory)][string]$SourceRoot)
$ErrorActionPreference='Stop'
$env:GOARCH='amd64'
$env:CGO_ENABLED='0'
$cmd='github.com/apernet/hysteria/app/v2/cmd'; $flags="-s -w -X $cmd.appVersion=v2.14.0-llhh.5.2 -X $cmd.appType=experimental -X $cmd.appCommit=c2b181e0b0e72b077e4b0b7297735af14d1f9929 -X $cmd.appToolchain=go1.26.11 -X $cmd.appArch=amd64 -X $cmd.appDate=2026-12-17 -X $cmd.libVersion=v0.65.1-0.20261109005002-2895f039137a";
Push-Location (Join-Path $SourceRoot 'app')
try {
 foreach($os in @('windows','linux')){
  $env:GOOS=$os
  $output=Join-Path $SourceRoot ("llhh-rebuild-"+$os+$(if($os -eq 'windows'){'.exe'}else{''}))
  go build -trimpath -ldflags "$flags -X $cmd.appPlatform=$os" -o $output .
  if($LASTEXITCODE -ne 0){throw 'Build failed'}
  Get-FileHash -LiteralPath $output
 }
} finally { Pop-Location }

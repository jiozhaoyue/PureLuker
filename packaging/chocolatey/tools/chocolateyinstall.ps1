$ErrorActionPreference = 'Stop'
$packageArgs = @{
  packageName    = 'pureluker'
  fileType       = 'exe'
  url64bit       = 'https://github.com/jiozhaoyue/PureLuker/releases/download/v0.1.0-rc.4/PureLuker_0.1.0-rc.4_x64-setup.exe'
  checksum64     = '0000000000000000000000000000000000000000000000000000000000000000'
  checksumType64 = 'sha256'
  silentArgs     = '/S'
  validExitCodes = @(0)
}
Install-ChocolateyPackage @packageArgs

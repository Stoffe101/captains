# Windows PowerShell 5.1. No listener, credential files, shell interpolation or T3 process control.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$node = (Get-Command node.exe).Source
$helper = Join-Path $PSScriptRoot 'transfer.mjs'
if ([int](& $node -p 'parseInt(process.versions.node,10)') -lt 24) {throw 'Node.js 24 required.'}
function Select-TransferPath([string]$title,[string]$filter,[bool]$save=$false) {
  if($save){$picker=New-Object Windows.Forms.SaveFileDialog}
  else{$picker=New-Object Windows.Forms.OpenFileDialog}
  try {
    $picker.Title=$title
    $picker.Filter=$filter
    if($picker.ShowDialog() -ne 'OK'){throw 'Cancelled.'}
    if($save -and (Test-Path -LiteralPath $picker.FileName)){throw 'Choose a new file. Overwrites are disabled.'}
    return $picker.FileName
  } finally {$picker.Dispose()}
}
function Read-TransferPassword([string]$label) {
  $secure=Read-Host $label -AsSecureString
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}
  finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose()}
}
function Invoke-TransferHelper($request) {
  $OutputEncoding=New-Object System.Text.UTF8Encoding($false)
  $reply=($request|ConvertTo-Json -Compress) | & $node --no-warnings $helper
  if ($LASTEXITCODE -ne 0){throw 'Transfer stopped. Review the error above.'}
  $reply | ConvertFrom-Json | Format-Table -AutoSize | Out-Host
}
$mode=Read-Host '[E]xport team, [I]mport team or extract [H]istory'
$filter='Captain team (*.captains)|*.captains'
$r=@{}
try {
  if($mode -eq 'E') {
    $r.action='export'
    $r.selection=Select-TransferPath 'Select the request downloaded from Backup > Manual file transfer > Download selection' 'Team selection|*.captain-request'
    $r.includeProject=((Read-Host 'Type PROJECT to include eligible working files, including uncommitted and some ignored files. Review secrets first. Enter skips') -ceq 'PROJECT')
    $r.file=Select-TransferPath 'Save encrypted team' $filter $true
  } elseif($mode -eq 'I' -or $mode -eq 'H') {
    $r.file=Select-TransferPath 'Open your own trusted team package' $filter
    if($mode -eq 'I'){
      $r.action='import'
      $r.returnCopy=((Read-Host 'Type RETURN to create a separate session copy for a return trip. Enter preserves session IDs') -ceq 'RETURN')
      $picker=New-Object Windows.Forms.FolderBrowserDialog
      $picker.Description='Choose the new project folder already added to T3. It must have no threads.'
      if($picker.ShowDialog() -ne 'OK'){throw 'Cancelled.'}
      $r.project=$picker.SelectedPath
      $picker.Dispose()
      $r.receipt=Select-TransferPath 'Save local profile receipt for Backup > Manual file transfer > Open receipt' 'Profile receipt|*.captain-receipt' $true
    } else {
      $r.action='history'
      $r.folder=$r.file+'.history'
      Write-Host "Extracting private plaintext messages and attachments to $($r.folder)"
      if((Read-Host 'Type EXTRACT to continue') -cne 'EXTRACT'){throw 'Cancelled.'}
    }
  } else {throw 'Cancelled.'}
  $r.password=Read-TransferPassword 'Team passphrase (12+ characters)'
  if ($mode -eq 'E' -and $r.password -cne (Read-TransferPassword 'Confirm passphrase')){throw 'Passphrases differ.'}
  Invoke-TransferHelper $r
  if($mode -eq 'I'){
    Write-Host "Preview only. Restore native sessions into this account for $($r.project). If projectFiles is positive the companion will restore those files here too."
    if((Read-Host 'Type IMPORT to write the listed sessions') -cne 'IMPORT'){throw 'Cancelled.'}
    $r.apply=$true
    Invoke-TransferHelper $r
    Write-Host 'Staged. In T3 open Backup > Manual file transfer > Open receipt and choose the receipt. Verify all Captains before assigning work.'
  } elseif($mode -eq 'E'){
    Write-Host 'Verified encrypted package. Copy the .captains file and any matching .captains.project file privately. Keep the passphrase separately.'
  }
} finally {$r.Clear()}

# Save a Cloudflare API token + account ID so GST Helper can be deployed to Cloudflare Pages.
# Opens a small window with two boxes. The token is checked with Cloudflare first, then saved ONLY
# in your Windows user environment variables (never in the project folder, never in git).
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -STA -File tools\set_cloudflare_token.ps1

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$font = New-Object System.Drawing.Font('Segoe UI', 10)
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Cloudflare token for GST Helper'
$form.ClientSize = New-Object System.Drawing.Size(520, 300)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$form.Font = $font

function Add-Label($text, $y, $h) {
  $l = New-Object System.Windows.Forms.Label
  $l.Text = $text; $l.Location = New-Object System.Drawing.Point(16, $y); $l.Size = New-Object System.Drawing.Size(488, $h)
  $form.Controls.Add($l); return $l
}

[void](Add-Label '1. API token (permission: Account > Cloudflare Pages > Edit). Right-click > Paste.' 14 22)
$tok = New-Object System.Windows.Forms.TextBox
$tok.Location = New-Object System.Drawing.Point(16, 40); $tok.Size = New-Object System.Drawing.Size(400, 26)
$tok.UseSystemPasswordChar = $true
$form.Controls.Add($tok)
$show = New-Object System.Windows.Forms.CheckBox
$show.Text = 'Show'; $show.Location = New-Object System.Drawing.Point(428, 41); $show.Size = New-Object System.Drawing.Size(80, 24)
$show.Add_CheckedChanged({ $tok.UseSystemPasswordChar = -not $show.Checked })
$form.Controls.Add($show)

[void](Add-Label '2. Account ID (32 letters and numbers). You can also paste the whole dashboard address.' 82 22)
$acc = New-Object System.Windows.Forms.TextBox
$acc.Location = New-Object System.Drawing.Point(16, 108); $acc.Size = New-Object System.Drawing.Size(488, 26)
$form.Controls.Add($acc)

$status = Add-Label '' 150 80
$status.ForeColor = [System.Drawing.Color]::FromArgb(64, 91, 83)

$save = New-Object System.Windows.Forms.Button
$save.Text = 'Check and save'; $save.Location = New-Object System.Drawing.Point(266, 244); $save.Size = New-Object System.Drawing.Size(150, 36)
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'; $cancel.Location = New-Object System.Drawing.Point(424, 244); $cancel.Size = New-Object System.Drawing.Size(80, 36)
$cancel.Add_Click({ $form.Tag = 'cancel'; $form.Close() })
$form.Controls.Add($save); $form.Controls.Add($cancel)
$form.AcceptButton = $save; $form.CancelButton = $cancel

$save.Add_Click({
  $status.ForeColor = [System.Drawing.Color]::FromArgb(64, 91, 83)
  $token = ("" + $tok.Text).Trim()
  $m = [regex]::Match(("" + $acc.Text).ToLower(), '[0-9a-f]{32}')
  if ($token.Length -lt 20) { $status.ForeColor = [System.Drawing.Color]::FromArgb(184, 80, 47); $status.Text = 'The token box looks empty or too short. Paste the token from Cloudflare.'; return }
  if (-not $m.Success) { $status.ForeColor = [System.Drawing.Color]::FromArgb(184, 80, 47); $status.Text = 'No account ID found. It is 32 letters and numbers, shown in the address bar after dash.cloudflare.com/'; return }
  $acct = $m.Value
  $status.Text = 'Checking with Cloudflare...'; $form.Refresh()
  try {
    $r = Invoke-RestMethod -Method Get -Uri ("https://api.cloudflare.com/client/v4/accounts/" + $acct + "/pages/projects") -Headers @{ Authorization = ("Bearer " + $token) }
    if (-not $r.success) { throw "Cloudflare said no." }
  } catch {
    $status.ForeColor = [System.Drawing.Color]::FromArgb(184, 80, 47)
    $status.Text = "Cloudflare did not accept this token for Pages on account $acct. Check the token permission is Account > Cloudflare Pages > Edit and the account ID is right. (" + $_.Exception.Message + ")"
    return
  }
  [Environment]::SetEnvironmentVariable('CLOUDFLARE_API_TOKEN', $token, 'User')
  [Environment]::SetEnvironmentVariable('CLOUDFLARE_ACCOUNT_ID', $acct, 'User')
  $form.Tag = 'saved'
  [void][System.Windows.Forms.MessageBox]::Show($form, 'Saved. The token works for Cloudflare Pages. Tell Claude: token saved.', 'Cloudflare token', 'OK', 'Information')
  $form.Close()
})

$form.Add_Shown({ $form.Activate(); $tok.Focus() })
[void]$form.ShowDialog()

if ($form.Tag -eq 'saved') { Write-Host 'Saved. The token works for Cloudflare Pages.' -ForegroundColor Green }
else { Write-Host 'Closed without saving.' -ForegroundColor Yellow }

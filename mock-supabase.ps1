# A stand-in for the few Supabase calls of the product cards page, for a local look only.
# Keeps everything in memory; every request counts as the same signed-in member of one team.
#   powershell -NoProfile -ExecutionPolicy Bypass -File mock-supabase.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1 -ApiUrl http://localhost:8791
#   powershell -NoProfile -ExecutionPolicy Bypass -File serve.ps1   (then http://localhost:8790/products/)
# In the page's browser console, sign in with a made-up session:
#   localStorage.setItem("ls.account.v1", JSON.stringify({access: "x", refresh: "x", email: "test@example.com", expiresAt: 4e12}))
# Never commit docs/ built for this: build again without -ApiUrl first.
# -MaxProducts / -MaxPhotos: the team's plan limits (small numbers show the "full" messages).
# The account page too (build with -PaddleToken test_0000000000 to see payment):
#   -Role owner|member, -Members <n>, -Billing none|active|cancels|past_due|canceled.
#   POST /mock/paid turns the subscription on, as Paddle's webhook would.
param([int]$Port = 8791, [int]$MaxProducts = 30, [int]$MaxPhotos = 6,
  [string]$Role = "owner", [int]$Members = 2, [string]$Billing = "none")
$ErrorActionPreference = "Stop"
$team = "11111111-2222-4333-8444-555555555555"
$products = [System.Collections.ArrayList]::new()
$files = @{}
$utf8 = New-Object System.Text.UTF8Encoding($false)

$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Stand-in Supabase at http://localhost:$Port/"

function Send($context, [int]$status, $data, [string]$type = "application/json") {
  $response = $context.Response
  $response.StatusCode = $status
  $response.Headers.Add("Access-Control-Allow-Origin", "*")
  if ($null -ne $data -and $context.Request.HttpMethod -ne "HEAD") {
    $bytes = if ($data -is [byte[]]) { $data } else { $utf8.GetBytes([string]$data) }
    $response.ContentType = $type
    $response.OutputStream.Write($bytes, 0, $bytes.Length)
  }
  $response.Close()
}
function Json($value) { ConvertTo-Json -InputObject $value -Depth 6 -Compress }
function Rows($list) { Json @($list | Where-Object { $null -ne $_ }) }
function IdOf($query) { if ($query -match "(?:^|&|\?)id=eq\.([0-9a-f-]{36})") { $Matches[1] } else { $null } }

while ($listener.IsListening) {
  $context = $listener.GetContext()
  $request = $context.Request
  try {
    if ($request.HttpMethod -eq "OPTIONS") {
      $context.Response.Headers.Add("Access-Control-Allow-Headers", "apikey, authorization, content-type, prefer, x-upsert")
      $context.Response.Headers.Add("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
      Send $context 204 $null
      continue
    }
    $path = $request.Url.AbsolutePath
    $query = $request.Url.Query
    $raw = New-Object System.IO.MemoryStream
    $request.InputStream.CopyTo($raw)
    $bytes = $raw.ToArray()
    $body = if ($bytes.Length -and $request.ContentType -like "application/json*") { $utf8.GetString($bytes) | ConvertFrom-Json } else { $null }
    Write-Host $request.HttpMethod $path $query

    if ($path -eq "/auth/v1/token") {
      Send $context 200 (Json @{ access_token = "x"; refresh_token = "x"; expires_in = 3600 })
    } elseif ($path -eq "/auth/v1/user") {
      Send $context 200 (Json @{ id = "00000000-0000-4000-8000-000000000001"; email = "test@example.com" })
    } elseif ($path -eq "/rest/v1/members") {
      $list = @(1..[Math]::Max(1, $Members) | ForEach-Object {
        @{ user_id = ("00000000-0000-4000-8000-{0:D12}" -f $_); email = "person$_@example.com"; joined_at = (Get-Date).AddDays(-$_).ToString("o")
           role = $(if ($_ -eq 1) { $Role } elseif ($Role -eq "member") { "owner" } else { "member" }) }
      })
      Send $context 200 (Json $list)
    } elseif ($path -eq "/rest/v1/teams") {
      $plan = if ($Billing -in @("active", "cancels", "past_due")) { "team5" } else { "trial" }
      Send $context 200 (Json @(@{ id = $team; name = "Test team"; invite_code = "ABCD-EFGH-IJKL"; plan = $plan; paid_until = (Get-Date).AddDays(20).ToString("o") }))
    } elseif ($path -eq "/rest/v1/rpc/team_access") {
      $paid = $Billing -in @("active", "cancels", "past_due")
      Send $context 200 (Json @{ plan = $(if ($paid) { "team5" } else { "trial" }); name = $(if ($paid) { "Up to 5 members" } else { "Free trial" })
        seats = $(if ($paid) { 5 } else { 10 }); members = $Members; until = (Get-Date).AddDays(20).ToString("o"); now = (Get-Date).ToString("o"); active = $true })
    } elseif ($path -eq "/rest/v1/rpc/team_billing") {
      $sub = $null
      if ($Billing -ne "none") {
        $status = switch ($Billing) { "cancels" { "active" } default { $Billing } }
        $sub = @{ status = $status; plan = "team5"; period_end = (Get-Date).AddDays(18).ToString("o")
          cancel_at = $(if ($Billing -eq "cancels") { (Get-Date).AddDays(18).ToString("o") } else { $null })
          card_url = "https://sandbox-buy.paddle.com/subscription/sub_01test/update-payment-method"
          cancel_url = "https://sandbox-buy.paddle.com/subscription/sub_01test/cancel" }
      }
      Send $context 200 (Json @{ owner = ($Role -eq "owner"); subscription = $sub })
    } elseif ($path -eq "/rest/v1/plans") {
      Send $context 200 (Json @(
        @{ id = "team5"; name = "Up to 5 members"; seats = 5; monthly_eur = 10; paddle_price = "pri_01test0000000000000005" },
        @{ id = "team10"; name = "Up to 10 members"; seats = 10; monthly_eur = 15; paddle_price = "pri_01test0000000000000010" },
        @{ id = "team_unlimited"; name = "More than 10 members"; seats = $null; monthly_eur = 20; paddle_price = "pri_01test0000000000000099" }))
    } elseif ($path -eq "/mock/paid") {
      $Billing = "active"
      Send $context 200 (Json @{ billing = $Billing })
    } elseif ($path -eq "/mock/state") {
      # e.g. /mock/state?billing=cancels&role=member&members=7
      if ($query -match "billing=(none|active|cancels|past_due|canceled)") { $Billing = $Matches[1] }
      if ($query -match "role=(owner|member)") { $Role = $Matches[1] }
      if ($query -match "members=(\d{1,2})") { $Members = [int]$Matches[1] }
      Send $context 200 (Json @{ billing = $Billing; role = $Role; members = $Members })
    } elseif ($path -eq "/rest/v1/rpc/product_room") {
      Send $context 200 (Json @{ team = $team; products = $MaxProducts; photos = $MaxPhotos; cards = $products.Count })
    } elseif ($path -eq "/rest/v1/products") {
      $id = IdOf $query
      switch ($request.HttpMethod) {
        "GET" {
          $list = if ($id) { $products | Where-Object { $_.id -eq $id } } else { $products | Sort-Object { $_.updated_at } -Descending }
          Send $context 200 (Rows $list)
        }
        "POST" {
          if (-not $body.title) { Send $context 400 (Json @{ message = "title is required" }); break }
          if ($products.Count -ge $MaxProducts) { Send $context 400 (Json @{ message = "Your team has $MaxProducts product cards, the most its plan allows for now. Delete one to add another." }); break }
          $row = [ordered]@{ id = [guid]::NewGuid().ToString(); team_id = $team; title = $body.title; description = [string]$body.description
            price = $body.price; currency = $body.currency; brand = [string]$body.brand; condition = [string]$body.condition
            sizes = @($body.sizes); photos = @(); updated_at = (Get-Date).ToString("o") }
          [void]$products.Add($row)
          Send $context 201 (Json @($row))
        }
        "PATCH" {
          $row = $products | Where-Object { $_.id -eq $id } | Select-Object -First 1
          if (-not $row) { Send $context 200 "[]"; break }
          foreach ($p in $body.PSObject.Properties) {
            if ($p.Name -eq "photos") {
              foreach ($f in @($p.Value)) { if ($f -notmatch ("^" + $team + "/" + $row.id + "/[A-Za-z0-9_-]{1,60}\.(jpg|png|webp)$")) { throw "Invalid photo." } }
              $row.photos = @($p.Value)
            } elseif ($p.Name -eq "sizes") { $row.sizes = @($p.Value) } else { $row[$p.Name] = $p.Value }
          }
          $row.updated_at = (Get-Date).ToString("o")
          Send $context 200 (Json @($row))
        }
        "DELETE" {
          $row = $products | Where-Object { $_.id -eq $id } | Select-Object -First 1
          if ($row) { $products.Remove($row) }
          Send $context 204 $null
        }
      }
    } elseif ($path -eq "/storage/v1/object/sign/product-photos" -and $request.HttpMethod -eq "POST") {
      $out = @($body.paths | ForEach-Object {
        if ($files.ContainsKey($_)) { @{ path = $_; signedURL = "/object/sign/product-photos/" + $_ + "?token=x"; error = $null } }
        else { @{ path = $_; signedURL = $null; error = "Object not found" } }
      })
      Send $context 200 (Json $out)
    } elseif ($path -like "/storage/v1/object/sign/product-photos/*" -and $request.HttpMethod -eq "GET") {
      $name = $path.Substring("/storage/v1/object/sign/product-photos/".Length)
      if ($files.ContainsKey($name)) { Send $context 200 $files[$name].bytes $files[$name].type } else { Send $context 404 (Json @{ message = "not found" }) }
    } elseif ($path -like "/storage/v1/object/product-photos/*" -and $request.HttpMethod -eq "POST") {
      $name = $path.Substring("/storage/v1/object/product-photos/".Length)
      if ($name -notmatch ("^" + $team + "/[0-9a-f-]{36}/[A-Za-z0-9_-]{1,60}\.(jpg|png|webp)$")) { Send $context 403 (Json @{ message = "new row violates row-level security policy" }); continue }
      $files[$name] = @{ bytes = $bytes; type = $request.ContentType }
      Write-Host ("  stored " + $bytes.Length + " bytes, " + $request.ContentType)
      Send $context 200 (Json @{ Key = "product-photos/" + $name })
    } elseif ($path -eq "/storage/v1/object/product-photos" -and $request.HttpMethod -eq "DELETE") {
      foreach ($name in @($body.prefixes)) { $files.Remove($name) }
      Send $context 200 "[]"
    } else {
      Send $context 404 (Json @{ message = "not in the stand-in: " + $request.HttpMethod + " " + $path })
    }
  } catch {
    Write-Host ("  error: " + $_)
    try { Send $context 400 (Json @{ message = [string]$_ }) } catch {}
  }
}

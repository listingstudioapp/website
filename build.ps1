# Builds the site into docs/ (served by GitHub Pages at https://listing-studio.app/).
#   src/**/*.html  page templates with {{key}} placeholders (src/account/index.html → docs/account/)
#   src/_parts/<name>.html  shared pieces, put into a page with {{> name}} (header, footer)
#   i18n/<lang>.json  texts per language; en.json is the source, a missing key falls back to English
#   src/*  every other top-level file is copied as is
# English goes to docs/, every other language to docs/<lang>/.
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
# A local look with the stand-in server (mock-supabase.ps1): add -ApiUrl http://localhost:8791.
# Never commit docs/ built that way: build again without -ApiUrl first.
# -PaddleToken: a made-up token for a local look at the payment section (the checkout itself
# then refuses to open).
param([string]$ApiUrl = "", [string]$PaddleToken = "")
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
$languages = @("en", "ru", "uk", "de", "cs", "pl", "nl", "sk", "fr", "es")
$site = "https://listing-studio.app/"
$storeUrl = "https://chromewebstore.google.com/detail/fepbplahmbmpnibjffdmapmmfhcnbipk"
# The Listing Studio server, the same public values as config.js in the extension. Row-level
# security decides what a signed-in person may read; there is no secret here.
$supabaseUrl = "https://uxztcprkgroaruyinere.supabase.co"
if ($ApiUrl) { $supabaseUrl = $ApiUrl.TrimEnd("/") }
$supabaseKey = "sb_publishable_rbJpVIiT32SIjtP6O11eRw_rfqOKGnt"
# Cloudflare Web Analytics (visit counts on listing-studio.app, no cookies). The token is public: it
# only lets a page report a visit. Empty means no counting. site.js loads the counter.
$statsToken = "42e2f99a7d22424eaf8072f43cd9884c"

# Payments on the Account page (Paddle). The client-side token is public by design (Paddle ->
# Developer tools -> Authentication -> Client-side tokens); "test_..." tokens belong to the
# sandbox, where only test cards work. Empty token = no payment section, the old note instead.
# The customer portal link (Paddle -> Customer portal) lets a customer change the card or cancel.
$clientToken = ""
$paddlePortal = ""
if ($PaddleToken) { $clientToken = $PaddleToken }
# Paddle's webhooks carry no "change card" / "cancel" links, so the page offers the general customer
# portal (the customer signs in there with the email of the purchase). The sandbox has its own.
if ($clientToken -like "test_*") { $paddlePortal = "https://sandbox-customer-portal.paddle.com/cpl_01m9138es7gerccpq833zc9m2w" }
if ($clientToken -and $clientToken -notmatch "^(test|live)_[A-Za-z0-9]{10,80}$") { throw "The Paddle token looks wrong." }
if ($paddlePortal -and $paddlePortal -notmatch "^https://[a-z0-9.-]*paddle\.com/[A-Za-z0-9_/-]{1,120}$") { throw "The Paddle portal link looks wrong." }
$paddleEnv = if ($clientToken -like "live_*") { "production" } else { "sandbox" }
# The seller named in the Terms (Paddle's review asks for it): the sole proprietor's legal name, in
# Latin letters as registered (FOP). Empty until the FOP exists; the build then warns.
$sellerName = ""

function Read-Texts([string]$lang) {
  $data = [System.IO.File]::ReadAllText((Join-Path $root "i18n/$lang.json"), $utf8) | ConvertFrom-Json
  $map = @{}
  foreach ($p in $data.PSObject.Properties) { $map[$p.Name] = [string]$p.Value }
  $map
}
function ConvertTo-Html([string]$s) { $s.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace('"', "&quot;") }
function Get-LangPath([string]$lang) { if ($lang -eq "en") { "" } else { "$lang/" } }
# For the link previews (og:locale); the pictures src/og-<lang>.png are drawn by og.ps1.
$locales = @{ en = "en_US"; ru = "ru_RU"; uk = "uk_UA"; de = "de_DE"; cs = "cs_CZ"; pl = "pl_PL"; nl = "nl_NL"; sk = "sk_SK"; fr = "fr_FR"; es = "es_ES" }

$english = Read-Texts "en"
$all = @{}
foreach ($lang in $languages) { $all[$lang] = Read-Texts $lang }

$out = Join-Path $root "docs"
if (Test-Path $out) { Get-ChildItem $out -Force | Where-Object { $_.Name -ne "CNAME" } | Remove-Item -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null

foreach ($file in Get-ChildItem (Join-Path $root "src") -File) {
  if ($file.Extension -ne ".html") { Copy-Item $file.FullName (Join-Path $out $file.Name) }
}

$versions = @{}
foreach ($file in Get-ChildItem (Join-Path $root "src") -File | Where-Object { $_.Extension -in ".js", ".css" }) {
  $versions[$file.Name] = (Get-FileHash $file.FullName -Algorithm SHA256).Hash.Substring(0, 10).ToLower()
}
$problems = @()
$srcRoot = (Resolve-Path (Join-Path $root "src")).Path
$partsDir = Join-Path $srcRoot "_parts"
foreach ($template in Get-ChildItem $srcRoot -Filter *.html -Recurse | Where-Object { $_.FullName -notlike "$partsDir*" }) {
  $html = [System.IO.File]::ReadAllText($template.FullName, $utf8)
  $html = [regex]::Replace($html, "\{\{>\s*([a-z0-9_-]+)\s*\}\}", {
    param($m)
    $part = Join-Path $partsDir ($m.Groups[1].Value + ".html")
    if (-not (Test-Path $part)) { throw "Missing part: " + $m.Groups[1].Value }
    [System.IO.File]::ReadAllText($part, $utf8).TrimEnd()
  })
  # The folder of the page under src/ ("" or "account/"), and its address under the language.
  $folder = $template.DirectoryName.Substring($srcRoot.Length).Trim("\", "/").Replace("\", "/")
  if ($folder) { $folder += "/" }
  $page = if ($template.Name -eq "index.html") { $folder } else { $folder + $template.Name }
  $depth = ($folder.ToCharArray() | Where-Object { $_ -eq "/" }).Count
  foreach ($lang in $languages) {
    $texts = $all[$lang]
    $langPath = Get-LangPath $lang
    $alternates = ($languages | ForEach-Object { '<link rel="alternate" hreflang="' + $_ + '" href="' + $site + (Get-LangPath $_) + $page + '">' }) -join "`n"
    $alternates += "`n" + '<link rel="alternate" hreflang="x-default" href="' + $site + $page + '">'
    # From this page back to the site root (where style.css lives).
    $prefix = "../" * ($depth + $(if ($lang -eq "en") { 0 } else { 1 }))
    $menu = ($languages | ForEach-Object {
      $current = if ($_ -eq $lang) { ' aria-current="page"' } else { "" }
      '<a href="' + $prefix + (Get-LangPath $_) + $page + '" hreflang="' + $_ + '" lang="' + $_ + '"' + $current + '>' + (ConvertTo-Html $all[$_]["lang_name"]) + '</a>'
    }) -join ""
    $special = @{
      lang = $lang; lang_code = $lang; og_locale = $locales[$lang]; root = $prefix; langpath = $langPath; path = $langPath + $page; page = $page
      alternates = $alternates; langmenu = $menu; store_url = $storeUrl
      supabase_url = $supabaseUrl; supabase_key = $supabaseKey; stats_token = $statsToken
      paddle_env = $paddleEnv; paddle_token = $clientToken; paddle_portal = $paddlePortal
      seller_name = $(if ($sellerName) { ConvertTo-Html $sellerName } else { "[seller name]" })
    }
    $result = [regex]::Replace($html, "\{\{([a-z0-9_]+)\}\}", {
      param($m)
      $key = $m.Groups[1].Value
      if ($special.ContainsKey($key)) { return $special[$key] }
      if ($texts.ContainsKey($key)) { return ConvertTo-Html $texts[$key] }
      if ($english.ContainsKey($key)) { $script:problems += "$lang/${key}: missing, English used"; return ConvertTo-Html $english[$key] }
      $script:problems += "${key}: no text in any language"; return ""
    })
    # Our own scripts and styles carry a mark of their content (?v=...): GitHub Pages lets browsers keep
    # them 10 minutes, and a page must not run an older script than the one it was built with.
    $result = [regex]::Replace($result, '(src|href)="((?:\.\./)*)([a-z0-9_-]+\.(?:js|css))"', {
      param($m)
      $name = $m.Groups[3].Value
      if (-not $versions.ContainsKey($name)) { return $m.Value }
      $m.Groups[1].Value + '="' + $m.Groups[2].Value + $name + '?v=' + $versions[$name] + '"'
    })
    $dir = Join-Path $out ($langPath + $folder)
    New-Item -ItemType Directory -Force $dir | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $dir $template.Name), $result, $utf8)
  }
}
foreach ($lang in $languages) {
  foreach ($key in $english.Keys) { if (-not $all[$lang].ContainsKey($key)) { $problems += "$lang/${key}: missing" } }
  foreach ($key in $all[$lang].Keys) { if (-not $english.ContainsKey($key)) { $problems += "$lang/${key}: not in en.json" } }
}
$problems | Sort-Object -Unique | ForEach-Object { Write-Warning $_ }
if (-not $sellerName) { Write-Warning 'The Terms show [seller name]: fill $sellerName in build.ps1 before publishing.' }
Write-Output ("Built " + $languages.Count + " languages into " + $out)

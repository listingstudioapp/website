# Builds the site into docs/ (served by GitHub Pages at https://listing-studio.app/).
#   src/*.html  page templates with {{key}} placeholders
#   i18n/<lang>.json  texts per language; en.json is the source, a missing key falls back to English
#   src/*  everything else is copied as is
# English goes to docs/, every other language to docs/<lang>/.
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
$languages = @("en", "ru", "de", "cs", "pl", "nl", "sk", "fr", "es")
$site = "https://listing-studio.app/"
$storeUrl = "https://chromewebstore.google.com/detail/fepbplahmbmpnibjffdmapmmfhcnbipk"

function Read-Texts([string]$lang) {
  $data = [System.IO.File]::ReadAllText((Join-Path $root "i18n/$lang.json"), $utf8) | ConvertFrom-Json
  $map = @{}
  foreach ($p in $data.PSObject.Properties) { $map[$p.Name] = [string]$p.Value }
  $map
}
function ConvertTo-Html([string]$s) { $s.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace('"', "&quot;") }
function Get-LangPath([string]$lang) { if ($lang -eq "en") { "" } else { "$lang/" } }

$english = Read-Texts "en"
$all = @{}
foreach ($lang in $languages) { $all[$lang] = Read-Texts $lang }

$out = Join-Path $root "docs"
if (Test-Path $out) { Get-ChildItem $out -Force | Where-Object { $_.Name -ne "CNAME" } | Remove-Item -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null

foreach ($file in Get-ChildItem (Join-Path $root "src") -File) {
  if ($file.Extension -ne ".html") { Copy-Item $file.FullName (Join-Path $out $file.Name) }
}

$problems = @()
foreach ($template in Get-ChildItem (Join-Path $root "src") -Filter *.html) {
  $html = [System.IO.File]::ReadAllText($template.FullName, $utf8)
  $page = if ($template.Name -eq "index.html") { "" } else { $template.Name }
  foreach ($lang in $languages) {
    $texts = $all[$lang]
    $langPath = Get-LangPath $lang
    $alternates = ($languages | ForEach-Object { '<link rel="alternate" hreflang="' + $_ + '" href="' + $site + (Get-LangPath $_) + $page + '">' }) -join "`n"
    $alternates += "`n" + '<link rel="alternate" hreflang="x-default" href="' + $site + $page + '">'
    $prefix = if ($lang -eq "en") { "" } else { "../" }
    $menu = ($languages | ForEach-Object {
      $current = if ($_ -eq $lang) { ' aria-current="page"' } else { "" }
      '<a href="' + $prefix + (Get-LangPath $_) + $page + '" hreflang="' + $_ + '" lang="' + $_ + '"' + $current + '>' + (ConvertTo-Html $all[$_]["lang_name"]) + '</a>'
    }) -join ""
    $special = @{
      lang = $lang; lang_code = $lang; root = $prefix; langpath = $langPath; path = $langPath + $page
      alternates = $alternates; langmenu = $menu; store_url = $storeUrl
    }
    $result = [regex]::Replace($html, "\{\{([a-z0-9_]+)\}\}", {
      param($m)
      $key = $m.Groups[1].Value
      if ($special.ContainsKey($key)) { return $special[$key] }
      if ($texts.ContainsKey($key)) { return ConvertTo-Html $texts[$key] }
      if ($english.ContainsKey($key)) { $script:problems += "$lang/${key}: missing, English used"; return ConvertTo-Html $english[$key] }
      $script:problems += "${key}: no text in any language"; return ""
    })
    $dir = Join-Path $out $langPath
    New-Item -ItemType Directory -Force $dir | Out-Null
    [System.IO.File]::WriteAllText((Join-Path $dir $template.Name), $result, $utf8)
  }
}
foreach ($lang in $languages) {
  foreach ($key in $english.Keys) { if (-not $all[$lang].ContainsKey($key)) { $problems += "$lang/${key}: missing" } }
  foreach ($key in $all[$lang].Keys) { if (-not $english.ContainsKey($key)) { $problems += "$lang/${key}: not in en.json" } }
}
$problems | Sort-Object -Unique | ForEach-Object { Write-Warning $_ }
Write-Output ("Built " + $languages.Count + " languages into " + $out)

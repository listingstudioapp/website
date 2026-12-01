# Draws the link preview pictures (Open Graph), one per language: src/og-<lang>.png, 1200 x 630.
# They show up when a link to the site is shared in a chat or a social network. The headline is
# hero_title and the line under it hero_note from i18n/<lang>.json, so run this again after
# changing those texts, then build.ps1:
#   powershell -NoProfile -ExecutionPolicy Bypass -File og.ps1
# The tag is the same drawing as tools/make-icons.ps1 in the extension repo.
# -Only ru,uk: draw just these languages.
param([string[]]$Only = @())
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$root = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
$languages = @("en", "ru", "uk", "de", "cs", "pl", "nl", "sk", "fr", "es")
$W = 1200; $H = 630
$teal = [System.Drawing.Color]::FromArgb(255, 20, 101, 107)
$tealDark = [System.Drawing.Color]::FromArgb(255, 12, 64, 69)
$ink = [System.Drawing.Color]::FromArgb(255, 24, 53, 64)
$soft = [System.Drawing.Color]::FromArgb(255, 191, 230, 226)
$font = "Segoe UI"

function New-RoundedRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $path
}

# The price tag inside a square at (x, y) of side s: body colour, hole colour, line colour.
function Draw-Tag($g, [single]$x, [single]$y, [single]$s, $body, $hole, $lines) {
  $u = { param($a, $b) New-Object System.Drawing.PointF ([single]($x + $a * $s)), ([single]($y + $b * $s)) }
  $tag = New-Object System.Drawing.Drawing2D.GraphicsPath
  $tag.AddPolygon([System.Drawing.PointF[]]@(
    (& $u 0.20 0.20), (& $u 0.52 0.20), (& $u 0.83 0.51), (& $u 0.51 0.83), (& $u 0.20 0.52)))
  $g.FillPath((New-Object System.Drawing.SolidBrush $body), $tag)
  $d = [single]($s * 0.13); $c = & $u 0.34 0.34
  $g.FillEllipse((New-Object System.Drawing.SolidBrush $hole), $c.X - $d / 2, $c.Y - $d / 2, $d, $d)
  if ($lines) {
    $pen = New-Object System.Drawing.Pen $lines, ([single]($s * 0.055))
    $pen.StartCap = $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawLine($pen, (& $u 0.44 0.52), (& $u 0.60 0.36))
    $g.DrawLine($pen, (& $u 0.52 0.60), (& $u 0.64 0.48))
  }
}

foreach ($lang in $languages) {
  if ($Only.Count -and $Only -notcontains $lang) { continue }
  $texts = [System.IO.File]::ReadAllText((Join-Path $root "i18n/$lang.json"), $utf8) | ConvertFrom-Json
  $bitmap = New-Object System.Drawing.Bitmap $W, $H
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias

  # Background: teal, a little darker to the lower right, and a large faint tag on the right.
  $rect = New-Object System.Drawing.Rectangle 0, 0, $W, $H
  $g.FillRectangle((New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $teal, $tealDark, ([single]35)), $rect)
  Draw-Tag $g 690 130 520 ([System.Drawing.Color]::FromArgb(30, 255, 255, 255)) ([System.Drawing.Color]::FromArgb(255, 17, 84, 90)) ([System.Drawing.Color]::FromArgb(26, 255, 255, 255))

  # Brand: the icon tile and the name.
  $g.FillPath([System.Drawing.Brushes]::White, (New-RoundedRect 80 72 76 76 17))
  Draw-Tag $g 80 72 76 $teal ([System.Drawing.Color]::White) $null
  $g.DrawString("Listing Studio", (New-Object System.Drawing.Font $font, ([single]34), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)),
    [System.Drawing.Brushes]::White, ([single]176), ([single]88))

  # Headline: as large as fits in three lines of the text column. A number stays with the next
  # word ("11 sites"), so it never ends a line on its own.
  $title = [regex]::Replace($texts.hero_title, "(\d+) ", "`$1" + [char]0xA0)
  $box = New-Object System.Drawing.RectangleF 80, 200, 760, 270
  $size = 78
  do {
    $headline = New-Object System.Drawing.Font $font, ([single]$size), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
    $measured = $g.MeasureString($title, $headline, [int]$box.Width)
    $size -= 2
  } while ($measured.Height -gt $box.Height -and $size -gt 40)
  $g.DrawString($title, $headline, [System.Drawing.Brushes]::White, $box)

  # Under it: "Chrome extension · no card needed", and the address at the bottom.
  $small = New-Object System.Drawing.Font $font, ([single]30), ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
  $g.DrawString($texts.hero_note, $small, (New-Object System.Drawing.SolidBrush $soft), ([single]80), ([single](208 + $measured.Height)))
  $g.DrawString("listing-studio.app", $small, (New-Object System.Drawing.SolidBrush $soft), ([single]80), ([single]530))

  $g.Dispose()
  $bitmap.Save((Join-Path $root "src/og-$lang.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
}
Write-Output ("Preview pictures written to " + (Join-Path $root "src"))

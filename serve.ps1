# Serves docs/ at http://localhost:8790/ for a local look (no Node or Python needed).
param([int]$Port = 8790)
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "docs")) + [IO.Path]::DirectorySeparatorChar
$types = @{ ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"; ".css" = "text/css; charset=utf-8";
            ".json" = "application/json; charset=utf-8"; ".png" = "image/png"; ".svg" = "image/svg+xml"; ".ico" = "image/x-icon" }
$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Serving $root at http://localhost:$Port/"
while ($listener.IsListening) {
  $context = $listener.GetContext()
  try {
    $path = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath).TrimStart('/')
    $file = [IO.Path]::GetFullPath((Join-Path $root $path))
    if (Test-Path -LiteralPath $file -PathType Container) {
      if (-not $path.EndsWith("/") -and $path) { $context.Response.Redirect("/$path/"); continue }
      $file = Join-Path $file "index.html"
    }
    if ($file.StartsWith($root) -and (Test-Path -LiteralPath $file -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($file)
      $type = $types[[IO.Path]::GetExtension($file).ToLower()]
      if (-not $type) { $type = "application/octet-stream" }
      $context.Response.ContentType = $type
      $context.Response.Headers.Add("Cache-Control", "no-store")
      $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $context.Response.StatusCode = 404
    }
  } catch {
    $context.Response.StatusCode = 500
  } finally {
    $context.Response.Close()
  }
}

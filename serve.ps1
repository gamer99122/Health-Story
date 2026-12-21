# Local static server bound to localhost only (Windows PowerShell 5.1 / PowerShell 7).
# Kept ASCII-only so PowerShell 5.1 parses it regardless of code page.
# Usage: powershell -ExecutionPolicy Bypass -File serve.ps1 [-Port 8080]
param([int]$Port = 8080)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot.TrimEnd('\') + '\'
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon' }
$csp = "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Serving http://localhost:$Port/  (Ctrl+C to stop)"
try {
    while ($listener.IsListening) {
        $ctx = $listener.GetContext()
        $res = $ctx.Response
        # A browser that cancels mid-response must not stop the server: handle each request on its own.
        try {
            $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
            if ($rel -eq '') { $rel = 'index.html' }
            $path = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $rel))
            $ext = [IO.Path]::GetExtension($path).ToLower()
            # Only files of known web types inside the site folder (no zip, no parent paths).
            if ($path.StartsWith($root) -and $types.ContainsKey($ext) -and (Test-Path -LiteralPath $path -PathType Leaf)) {
                $bytes = [IO.File]::ReadAllBytes($path)
                $res.ContentType = $types[$ext]
                $res.Headers.Add('X-Content-Type-Options', 'nosniff')
                $res.Headers.Add('Content-Security-Policy', $csp)
                $res.Headers.Add('Cache-Control', 'no-cache')
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            } else {
                $res.StatusCode = 404
            }
        } catch {
            Write-Host "Request failed: $($_.Exception.Message)"
        } finally {
            try { $res.Close() } catch { }
        }
    }
} finally {
    $listener.Stop()
}

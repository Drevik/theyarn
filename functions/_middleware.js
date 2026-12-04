import retired from "./retired_410_paths.json";

const GONE_SLUGS = new Set(retired.gone_slugs || []);
const GONE_PREFIXES = new Set(retired.gone_prefixes || []);

const GONE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="robots" content="noindex">
  <title>410 Gone — The Yarn</title>
</head>
<body style="font-family:system-ui,sans-serif;max-width:600px;margin:4rem auto;padding:0 1.25rem;color:#222;">
  <h1>410 — Guide Retired</h1>
  <p>This archived article is no longer maintained on The Yarn. Browse our active tested hardware and workshop guides on <a href="/">the homepage</a>.</p>
</body>
</html>`;

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const seg = url.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
  if (seg && (GONE_SLUGS.has(seg) || GONE_PREFIXES.has(seg))) {
    return new Response(GONE_HTML, {
      status: 410,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "noindex",
        "Cache-Control": "public, max-age=3600"
      }
    });
  }
  return context.next();
}

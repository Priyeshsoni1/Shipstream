import { readFileSync } from 'node:fs';
import { Router } from 'express';
import YAML from 'yaml';

/**
 * Serves an OpenAPI 3 spec at /docs/openapi.json and Swagger UI at /docs.
 * Swagger UI assets come from a CDN so the same route works inside serverless bundles.
 * @param {{ specPath: string, title: string }} options
 */
export function docsRouter({ specPath, title }) {
  const router = Router();
  let spec;
  const load = () => {
    if (!spec) spec = YAML.parse(readFileSync(specPath, 'utf8'));
    return spec;
  };

  router.get('/docs/openapi.json', (_req, res) => res.json(load()));
  router.get(['/docs', '/docs/'], (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${title} · API docs</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css"/>
<style>body{margin:0;background:#fafafa}.topbar{display:none}</style></head>
<body><div id="ui"></div>
<script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>
  const base = window.location.pathname.replace(/\\/$/, '');
  window.ui = SwaggerUIBundle({ url: base + '/openapi.json', dom_id: '#ui', persistAuthorization: true, deepLinking: true });
</script></body></html>`);
  });
  return router;
}

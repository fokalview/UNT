'use strict';
// Entry point: node Server/server.js
// Environment: PORT (default 8787), HOST (default 127.0.0.1), CLAREZA_DB (default ./clareza.db),
// OPENAI_API_KEY + OPENAI_MODEL (optional; without them lesson jobs use the offline source layout).
const fs = require('node:fs'), path = require('node:path');
// The project was spelled "Clarenza" before December 2026: old CLARENZA_* variables and an existing
// clarenza.db next to this file keep working.
for (const key of Object.keys(process.env)) { const now = key.replace(/^CLARENZA_/, 'CLAREZA_'); if (now !== key && process.env[now] === undefined) process.env[now] = process.env[key]; }
const defaultDb = [path.join(__dirname, 'clareza.db'), path.join(__dirname, 'clarenza.db')].find(f => fs.existsSync(f)) || path.join(__dirname, 'clareza.db');
const { createApp } = require('./app');
const { offlineGenerator, openAiGenerator } = require('./generator');
const { createRenderer } = require('./pages');

const useAi = process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL;
const renderer = createRenderer();
const app = createApp({
  renderer: renderer.available.pdf ? renderer : null,
  dbFile: process.env.CLAREZA_DB || defaultDb,
  generator: useAi ? openAiGenerator({ apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL }) : offlineGenerator,
});
const port = Number(process.env.PORT) || 8787, host = process.env.HOST || '127.0.0.1';
app.server.listen(port, host, () => console.log('Clareza hosted service on http://' + host + ':' + port + ' — AI ' + (useAi ? 'configured' : 'not configured') + '. Page images: ' + (renderer.available.office ? 'all file types' : renderer.available.pdf ? 'PDF only (LibreOffice not found)' : 'off (Poppler not found)') + (renderer.available.pdf ? ', ' + (renderer.available.webp ? 'WebP' : 'PNG') : '') + '. Open /watch in a browser.'));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close().then(() => process.exit(0)));

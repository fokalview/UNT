'use strict';
// Turns an uploaded file into page images for the smart board and the student monitor.
//
// This is the one part of the server that needs programs installed on the machine:
//   LibreOffice (soffice)   Word, PowerPoint, Excel, CSV and text -> PDF
//   Poppler (pdftoppm)      PDF -> one PNG per page
//   cwebp or ImageMagick    PNG -> WebP (optional; without it pages stay PNG)
// Paths can be set with CLARENZA_SOFFICE, CLARENZA_PDFTOPPM, CLARENZA_CWEBP and CLARENZA_CONVERT.
// When a program is missing the server still runs: files upload and open in the viewer, and the
// board falls back to the text that was read from the file.
//
// LibreOffice opens files that strangers' teachers upload. It runs headless with a throwaway
// profile, a time limit and no restore; macros do not run in a headless conversion. Run the server
// as an unprivileged user, and in a container where you can.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFile } = require('node:child_process');
const { pdfText } = require('./pdf');

const MAX_PAGES = 200, DPI = 144, QUALITY = 82;

function find(name, override) {
  if (override) return fs.existsSync(override) ? override : null;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) for (const ext of process.platform === 'win32' ? ['.exe', '.com', ''] : ['']) { const p = path.join(dir, name + ext); try { if (dir && fs.statSync(p).isFile()) return p; } catch {} }
  return null;
}
const run = (file, args, timeout, cwd) => new Promise((resolve, reject) => execFile(file, args, { timeout, cwd, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => error ? reject(new Error(error.killed ? 'timed out' : String(stderr || error.message).split('\n')[0].slice(0, 200))) : resolve(stdout)));
const pngSize = b => b.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : { width: 0, height: 0 };

function createRenderer(env = process.env) {
  const soffice = find('soffice', env.CLARENZA_SOFFICE), pdftoppm = find('pdftoppm', env.CLARENZA_PDFTOPPM), cwebp = find('cwebp', env.CLARENZA_CWEBP);
  const convert = cwebp ? null : find('magick', env.CLARENZA_CONVERT) || find('convert', env.CLARENZA_CONVERT);
  const available = { office: !!soffice && !!pdftoppm, pdf: !!pdftoppm, webp: !!(cwebp || convert) };
  let chain = Promise.resolve(); // one conversion at a time: LibreOffice is heavy

  async function work(kind, buffer) {
    if (!pdftoppm) throw new Error('Page images need Poppler (pdftoppm) on the server.');
    if (kind !== 'pdf' && !soffice) throw new Error('Page images for Office files need LibreOffice on the server.');
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'clarenza-pages-'));
    try {
      const ext = kind === 'md' ? 'txt' : kind, input = path.join(dir, 'in.' + ext);
      await fs.promises.writeFile(input, buffer);
      let pdf = input;
      if (kind !== 'pdf') {
        await run(soffice, ['--headless', '--norestore', '--nolockcheck', '--nodefault', '-env:UserInstallation=file://' + path.join(dir, 'profile').replace(/\\/g, '/'), '--convert-to', 'pdf', '--outdir', dir, input], 180000, dir);
        pdf = path.join(dir, 'in.pdf');
        if (!fs.existsSync(pdf)) throw new Error('LibreOffice could not convert this file.');
      }
      let texts = [];
      try { texts = pdfText(await fs.promises.readFile(pdf)).textPages; } catch { /* pages without their text are still pages */ }
      await run(pdftoppm, ['-png', '-r', String(DPI), '-l', String(MAX_PAGES), pdf, path.join(dir, 'p')], 180000, dir);
      const names = (await fs.promises.readdir(dir)).filter(n => /^p-\d+\.png$/.test(n)).sort((a, b) => Number(a.slice(2, -4)) - Number(b.slice(2, -4)));
      if (!names.length) throw new Error('No pages could be drawn from this file.');
      const pages = [];
      for (const [i, name] of names.entries()) {
        const png = path.join(dir, name), size = pngSize(await fs.promises.readFile(png));
        let data = null, mime = 'image/png';
        if (cwebp || convert) {
          const out = png.replace(/\.png$/, '.webp');
          try { await (cwebp ? run(cwebp, ['-quiet', '-q', String(QUALITY), png, '-o', out], 60000, dir) : run(convert, [png, '-quality', String(QUALITY), out], 60000, dir)); data = await fs.promises.readFile(out); mime = 'image/webp'; } catch { data = null; }
        }
        if (!data) data = await fs.promises.readFile(png);
        pages.push({ mime, width: size.width, height: size.height, data, text: texts[i] || '' });
      }
      return { pages, truncated: names.length >= MAX_PAGES };
    } finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }
  const render = (kind, buffer) => { const job = chain.then(() => work(kind, buffer)); chain = job.catch(() => {}); return job; };
  return { available, render };
}

module.exports = { createRenderer, MAX_PAGES };

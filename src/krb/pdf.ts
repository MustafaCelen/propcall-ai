// KRB raporu → PDF (puppeteer-core + sistem Chromium). Dockerfile'da chromium kurulu,
// PUPPETEER_EXECUTABLE_PATH ile yol verilir; yerelde Edge/Chrome yolu env ile gösterilebilir.
// Tarayıcı tek örnek, istekler sırayla (bellek: Railway konteynerinde Chromium ~150 MB).
import puppeteer, { Browser } from 'puppeteer-core';

const CANDIDATES = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
].filter(Boolean) as string[];

let browserP: Promise<Browser> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function getBrowser(): Promise<Browser> {
  if (!browserP) {
    browserP = (async () => {
      const fs = await import('fs');
      const exe = CANDIDATES.find(p => { try { return fs.existsSync(p); } catch { return false; } });
      if (!exe) throw new Error('Chromium bulunamadı (PUPPETEER_EXECUTABLE_PATH)');
      const b = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'] });
      b.on('disconnected', () => { browserP = null; });
      return b;
    })().catch(err => { browserP = null; throw err; });
  }
  return browserP;
}

export function htmlToPdf(html: string): Promise<Buffer> {
  const job = queue.then(async () => {
    const b = await getBrowser();
    const page = await b.newPage();
    try {
      await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30_000 });
      const pdf = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '12mm', right: '12mm' } });
      return Buffer.from(pdf);
    } finally { await page.close().catch(() => {}); }
  });
  queue = job.catch(() => {});
  return job;
}

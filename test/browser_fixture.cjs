const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.DEVICE_CENTER_PLAYWRIGHT || 'playwright');

async function browserFixture(existingBrowser) {
  const browser = existingBrowser || await chromium.launch({ headless: true, ...(process.env.DEVICE_CENTER_CHROMIUM ? { executablePath: process.env.DEVICE_CENTER_CHROMIUM } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    await page.route('http://device-center.test/**', async (route) => {
      const name = new URL(route.request().url()).pathname;
      const filename = name === '/' ? 'index.html' : path.basename(name);
      try {
        const body = await fs.readFile(path.join(__dirname, '../public', filename));
        await route.fulfill({ body, contentType: filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.css') ? 'text/css' : filename.endsWith('.png') ? 'image/png' : 'text/html' });
      } catch (_) { await route.fulfill({ status: 404, body: 'Not found' }); }
    });
    return { browser, page, url: 'http://device-center.test/' };
  } catch (error) { await browser.close(); throw error; }
}
module.exports = { browserFixture };

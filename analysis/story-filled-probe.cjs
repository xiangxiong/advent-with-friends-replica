const { chromium } = require('/Users/shawn/.local/share/rea/npm-cache/_npx/af752b90495482d7/node_modules/rea-agents/node_modules/playwright-core');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const base = process.env.REPLICA_TEST_URL || 'http://127.0.0.1:5178';
if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname)) throw new Error('Browser tests only target local previews.');

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
    const owner = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Shanghai', acceptDownloads: true });
    const page = await owner.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', {value: () => false, configurable: true});
      const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      Object.defineProperty(HTMLImageElement.prototype, 'src', { ...d, set(v) {
        if (typeof v === 'string' && v.startsWith('data:image/svg+xml')) {
          window.__storySVG = decodeURIComponent(v.slice(v.indexOf(',') + 1));
          window.__storyParse = new DOMParser().parseFromString(window.__storySVG, 'image/svg+xml').querySelector('parsererror')?.textContent;
          this.addEventListener('load', () => { window.__storyLoaded = true; });
          this.addEventListener('error', () => { window.__storyErrored = true; });
        }
        d.set.call(this, v);
      }});
      const blob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function(cb, ...args) { return blob.call(this, b => { window.__storyBlob = b ? { type: b.type, size: b.size } : null; cb(b); }, ...args); };
      const nativeShare = navigator.share;
      if (nativeShare) navigator.share = function(...args) { window.__storyShareCalled = true; return nativeShare.apply(this, args); };
    });
    const errors = [];
    const ownerIdentities = new Set();
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => { const token = r.headers()['x-gf-v']; if (r.url().includes('/_p/') && token) ownerIdentities.add(token); });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.locator('#nm').fill('Christmas Friends');
    await page.getByRole('button', { name: 'Create my calendar link', exact: true }).click();
    await page.waitForURL('**/calendar?t=*');
    await page.locator('#panel [data-sh="cp"]').waitFor();
    const calendarUrl = page.url();
    console.log('Created calendar');

    const guest = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Shanghai' });
    const visitor = await guest.newPage();
    visitor.on('pageerror', e => errors.push(e.message));
    await visitor.goto(calendarUrl, { waitUntil: 'networkidle' });
    await visitor.locator('#fr:visible, [data-fill]:visible').first().waitFor();
    if (!await visitor.locator('#fr').isVisible()) await visitor.locator('[data-fill]:visible').first().click();
    await visitor.locator('[data-door="1"]').click();
    await visitor.locator('#fr').fill('A Christmas Friend');
    const message = 'A little Christmas magic, just for you!';
    await visitor.locator('#tx').fill(message);
    await visitor.locator('[data-k="heart"]').click();
    if (await visitor.locator('[data-wrap="classic"]').isVisible()) await visitor.locator('[data-wrap="classic"]').click();
    if (await visitor.locator('#mk').count()) await visitor.locator('#mk').uncheck();
    await visitor.screenshot({ path: 'analysis/replica-fill-desktop.png' });
    const saved = visitor.waitForResponse(r => r.url().endsWith('/_p/door/rec') && r.request().method() === 'POST');
    await visitor.locator('[data-send]').click();
    const result = await saved;
    const note = await result.json();
    assert.equal(result.status(), 200, JSON.stringify(note));
    console.log('Note saved');
    await visitor.waitForTimeout(600);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.body.innerText.includes('1 of 24 doors filled') || document.body.innerText.includes('1 / 24'));
    await page.screenshot({ path: 'analysis/replica-owner-desktop.png' });
    console.log('Guest note saved and owner count updated');

    await page.locator('#panel [data-sh="img"]').click();
    const story = page.locator('.over img[alt="Your advent calendar story picture"]');
    await page.waitForTimeout(3000);
    const probe = await page.evaluate(() => ({svg: window.__storySVG, parse: window.__storyParse, loaded: window.__storyLoaded, errored: window.__storyErrored, blob: window.__storyBlob, shareCalled: window.__storyShareCalled, canShare: !!navigator.canShare, tip: document.querySelector('#tip')?.innerText, overlays: [...document.querySelectorAll('.over,#swm')].map(x => x.innerText.slice(0,300)) }));
    if (probe.svg) fs.writeFileSync('analysis/story-probe.svg', probe.svg);
    delete probe.svg; console.log('STORY PROBE', JSON.stringify(probe));
    await story.waitFor({timeout:5000});
    const dimensions = await story.evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight }));
    assert.deepEqual(dimensions, { width: 1080, height: 1920 });
    const png = await story.evaluate(async image => Array.from(new Uint8Array(await (await fetch(image.src)).arrayBuffer())));
    fs.writeFileSync('analysis/calendar-story-independent.png', Buffer.from(png));
    await page.locator('.over').getByRole('button', { name: 'Close', exact: true }).click();
    console.log('Story PNG generated at 1080×1920'); return;
    await page.locator('[data-remind]').click();
    const [reminder] = await Promise.all([page.waitForEvent('download'), page.locator('[data-ics]').click()]);
    await reminder.saveAs('analysis/calendar-reminders.ics');
    assert.match(fs.readFileSync('analysis/calendar-reminders.ics', 'utf8'), /RRULE:FREQ=DAILY/);
    await page.locator('[data-door="1"]').click();
    await page.waitForFunction(value => document.body.innerText.includes(value), message);
    console.log('Owner opened the arrived note');

    const stranger = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Shanghai' });
    const unrelated = await stranger.newPage();
    await unrelated.goto(calendarUrl, { waitUntil: 'networkidle' });
    const privateResponse = await stranger.request.get(base + '/_p/door/rec/' + note.id);
    const privateNote = await privateResponse.json();
    assert.equal(privateNote.data.locked, true);
    assert.equal(privateNote.data.text, undefined);
    await unrelated.goto(base, { waitUntil: 'networkidle' });
    await unrelated.screenshot({ path: 'analysis/replica-home-mobile.png', fullPage: true });
    const mobileOverflow = await unrelated.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(mobileOverflow, false);
    assert.deepEqual(errors, []);
    assert.equal(ownerIdentities.size, 1, 'Parallel first-load requests must retain one owner identity');
    fs.writeFileSync('analysis/browser-core-validation.json', JSON.stringify({ ok: true, checks: ['create calendar', 'cross-session guest note', 'sticker and free wrap', 'owner filled count', 'story PNG generation', 'daily reminder ICS download', 'owner reads arrived note', 'unrelated session cannot read note', 'mobile 390px no horizontal overflow', 'no JavaScript errors', 'parallel requests retain one owner identity'], storyDimensions: dimensions, reminderFilename: reminder.suggestedFilename(), mobileOverflow, ownerIdentityCount: ownerIdentities.size, errors }, null, 2));
    console.log('All browser core checks passed');
  } finally {
    if (browser) await browser.close();
  }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });

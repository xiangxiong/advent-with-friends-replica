const { chromium } = require('/Users/shawn/.local/share/rea/npm-cache/_npx/af752b90495482d7/node_modules/rea-agents/node_modules/playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const project = path.resolve(__dirname, '..');
const analysis = path.join(project, 'analysis');
const base = process.env.QA_BASE_URL || 'http://127.0.0.1:5178';
const mobileOnly = process.argv.includes('--mobile-only');
const report = { base_url: base, games: {}, mobile: null, console_errors: [], blocked_external_requests: [] };
if (mobileOnly && fs.existsSync(path.join(analysis, 'browser-games-smoke.json'))) {
  report.games = JSON.parse(fs.readFileSync(path.join(analysis, 'browser-games-smoke.json'), 'utf8')).games;
}
const dictionary = ['SNOWMAN', 'REINDEER', 'STOCKING', 'MISTLETOE', 'CANDYCANE', 'SLEIGH', 'GINGERBREAD', 'ORNAMENT', 'TINSEL', 'NORTHPOLE', 'PRESENTS', 'CAROLS', 'ELVES', 'WREATH', 'COCOA', 'SNOWFLAKE', 'CHIMNEY', 'HOLLY', 'ICICLE', 'FIREPLACE'];

// Observe the canvas draw calls without changing animation, state, collision,
// randomness, or scoring. Pointer input follows the coordinates being painted.
function observeCanvas() {
  const proto = CanvasRenderingContext2D.prototype;
  const clear = proto.clearRect;
  const text = proto.fillText;
  const arc = proto.arc;
  proto.clearRect = function (...args) {
    if (this.canvas.classList.contains('gx-cv')) this.canvas.__qaDraw = { text: [], arcs: [] };
    return clear.apply(this, args);
  };
  proto.fillText = function (...args) {
    if (this.canvas.__qaDraw) this.canvas.__qaDraw.text.push({ text: String(args[0]), x: args[1], y: args[2] });
    return text.apply(this, args);
  };
  proto.arc = function (...args) {
    if (this.canvas.__qaDraw) this.canvas.__qaDraw.arcs.push({ x: args[0], y: args[1], radius: args[2] });
    return arc.apply(this, args);
  };
}

async function main() {
  fs.mkdirSync(analysis, { recursive: true });
  const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  try {
    if (!mobileOnly) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === new URL(base).origin) return route.continue();
      report.blocked_external_requests.push(route.request().url());
      return route.abort();
    });
    await context.addInitScript(observeCanvas);
    const page = await context.newPage();
    page.on('pageerror', error => report.console_errors.push(String(error)));
    await page.goto(base + '/games', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-g="catch"]').waitFor();
    assert.equal(await page.locator('[data-g]').count(), 4);
    const screenshot = name => page.screenshot({ path: path.join(analysis, name), fullPage: false });
    const score = () => page.locator('#gxs').innerText();
    const isEnded = () => page.locator('#gxe').isVisible();
    async function open(game, title) {
      await page.locator(`[data-g="${game}"]`).click();
      await page.locator('#gxo').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#gxt').innerText(), title);
    }
    async function close() {
      await page.locator('#gxx').click();
      await page.locator('#gxo').waitFor({ state: 'hidden' });
    }

    await open('catch', 'Gift Catch');
    const startCatch = Date.now();
    let catchMoves = 0;
    let catchScore = 0;
    while (Date.now() - startCatch < 45000 && !await isEnded()) {
      const frame = await page.locator('.gx-cv').evaluate(canvas => ({ draw: canvas.__qaDraw, height: parseFloat(canvas.style.height) }));
      const box = await page.locator('.gx-cv').boundingBox();
      const items = (frame.draw?.text || []).filter(item => item.text !== '🛷' && item.y > 0 && item.y < frame.height - 20);
      const wanted = items.filter(item => catchScore ? item.text === '🪨' : item.text !== '🪨').sort((a, b) => b.y - a.y)[0];
      if (box && wanted) {
        await page.mouse.move(box.x + wanted.x, box.y + frame.height - 36);
        catchMoves++;
      }
      catchScore = Number((await score()).match(/Score (\d+)/)?.[1] || 0);
      await page.waitForTimeout(90);
    }
    const catchEnded = await isEnded();
    assert.ok(catchScore > 0, 'Gift Catch pointer movement must catch and score an actual gift');
    report.games.catch = { started: true, pointer_moves: catchMoves, score: catchScore, ended: catchEnded, end_text: catchEnded ? await page.locator('#gxe .gx-big').innerText() : null };
    await screenshot('games-catch-score.png');
    await close();
    console.log('Gift Catch:', JSON.stringify(report.games.catch));

    await open('pop', 'Ornament Pop');
    let popHits = 0;
    const startPop = Date.now();
    while (Date.now() - startPop < 12000 && popHits < 2 && !await isEnded()) {
      const frame = await page.locator('.gx-cv').evaluate(canvas => ({ draw: canvas.__qaDraw, height: parseFloat(canvas.style.height) }));
      const ornament = (frame.draw?.arcs || []).find(item => item.radius > 10 && item.y > item.radius + 15 && item.y < frame.height - item.radius);
      const box = await page.locator('.gx-cv').boundingBox();
      if (ornament && box) {
        const before = Number((await score()).match(/Score (\d+)/)?.[1] || 0);
        await page.mouse.click(box.x + ornament.x, box.y + ornament.y);
        await page.waitForTimeout(100);
        const after = Number((await score()).match(/Score (\d+)/)?.[1] || 0);
        if (after > before) popHits++;
      }
      await page.waitForTimeout(100);
    }
    assert.ok(popHits > 0, 'Ornament Pop pointer clicks must score an actual ornament');
    const popScore = await score();
    await screenshot('games-pop-score.png');
    await page.locator('#gxe').waitFor({ state: 'visible', timeout: 25000 });
    report.games.pop = { started: true, successful_pointer_hits: popHits, score: popScore, ended: true, end_text: await page.locator('#gxe .gx-big').innerText() };
    await screenshot('games-pop-end.png');
    await close();
    assert.match(await page.locator('[data-best="pop"]').innerText(), /Best: \d+/);
    console.log('Ornament Pop:', JSON.stringify(report.games.pop));

    await open('match', 'Stocking Match');
    const cards = page.locator('.gx-mc');
    assert.equal(await cards.count(), 16);
    const values = await cards.locator('span').allTextContents();
    const wrongSecond = values.findIndex(value => value !== values[0]);
    await cards.nth(0).click();
    await cards.nth(wrongSecond).click();
    await page.waitForFunction(() => document.querySelectorAll('.gx-mc.up').length === 0);
    const pairs = new Map();
    values.forEach((value, index) => pairs.set(value, [...(pairs.get(value) || []), index]));
    for (const indexes of pairs.values()) {
      assert.equal(indexes.length, 2);
      await cards.nth(indexes[0]).click();
      await cards.nth(indexes[1]).click();
    }
    await page.locator('#gxe').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.gx-mc.ok').count(), 16);
    const matchEnd = await page.locator('#gxe .gx-big').innerText();
    assert.match(matchEnd, /^9 moves/);
    report.games.match = { started: true, mismatch_recovered: true, matched_pairs: 8, ended: true, end_text: matchEnd };
    await screenshot('games-match-end.png');
    await close();
    assert.equal(await page.locator('[data-best="match"]').innerText(), 'Best: 9');
    console.log('Stocking Match:', JSON.stringify(report.games.match));

    await open('words', 'Merry Words');
    await page.locator('#gxw').fill('NOTAWORD');
    await page.locator('#gxok').click();
    assert.equal(await page.locator('#gxh').innerText(), 'Not quite, try again!');
    for (let index = 0; index < 8; index++) {
      const scrambled = await page.locator('.gx-scr span').allTextContents();
      const signature = scrambled.join('').split('').sort().join('');
      const answer = dictionary.find(word => word.split('').sort().join('') === signature);
      assert.ok(answer, `Known Christmas anagram: ${scrambled.join('')}`);
      await page.locator('#gxw').fill(answer);
      await page.locator('#gxok').click();
    }
    await page.locator('#gxe').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#gxe .gx-big').innerText(), '8/8 words');
    report.games.words = { started: true, wrong_answer_rejected: true, correct_answers: 8, ended: true, end_text: '8/8 words' };
    await screenshot('games-words-end.png');
    await close();
    assert.equal(await page.locator('[data-best="words"]').innerText(), 'Best: 8');
    console.log('Merry Words:', JSON.stringify(report.games.words));
    await context.close();
    }

    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const mobilePage = await mobile.newPage();
    mobilePage.on('pageerror', error => report.console_errors.push('mobile: ' + error));
    await mobilePage.goto(base, { waitUntil: 'domcontentloaded' });
    await mobilePage.locator('#nm').waitFor();
    await mobilePage.waitForFunction(() => document.querySelectorAll('#grid .door').length === 24);
    await mobilePage.evaluate(() => document.fonts.ready);
    report.mobile = await mobilePage.evaluate(() => ({ width: innerWidth, client_width: document.documentElement.clientWidth, document_width: document.documentElement.scrollWidth, body_width: document.body.scrollWidth, gift_count: document.querySelectorAll('#grid .door').length, form_visible: !!document.querySelector('#nm'), table: [...document.querySelectorAll('.prose table')].map(table => ({ width: table.getBoundingClientRect().width, scroll_width: table.scrollWidth, overflow_x: getComputedStyle(table).overflowX })) }));
    await mobilePage.screenshot({ path: path.join(analysis, 'mobile-home-390.png'), fullPage: false });
    assert.ok(report.mobile.width <= 391, JSON.stringify(report.mobile));
    assert.ok(report.mobile.document_width <= 391, JSON.stringify(report.mobile));
    assert.ok(report.mobile.body_width <= 391, JSON.stringify(report.mobile));
    console.log('Mobile:', JSON.stringify(report.mobile));
    await mobile.close();
    assert.deepEqual(report.console_errors, []);
    report.passed = true;
  } catch (error) {
    report.passed = false;
    report.error = String(error.stack || error);
    throw error;
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(analysis, 'browser-games-smoke.json'), JSON.stringify(report, null, 2));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

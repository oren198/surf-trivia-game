// Headless Chrome (system Chrome via playwright-core), touch + device emulation against a local server.
const { chromium, devices } = require('playwright-core');
const assert = require('assert');
const start = require('./server');
const OUT = process.env.OUT || require('path').join(__dirname, 'shots-out');
require('fs').mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, cond, extra) => { results.push([name, !!cond, extra]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) process.exitCode = 1; };

(async () => {
  const srv = await start(8765);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  const BASE = 'http://localhost:8765/';

  const configs = [
    ['iphone-portrait', devices['iPhone 13']],
    ['iphone-landscape', devices['iPhone 13 landscape']],
    ['ipad-portrait', devices['iPad (gen 7)']],
    ['ipad-landscape', devices['iPad (gen 7) landscape']],
    ['android-landscape-toolbars', { viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625 }, { width: 915, height: 360, offsetTop: 0, offsetLeft: 0 }],
    ['pixel-portrait', { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625 }],
  ];

  for (const [label, dev, fakeVV] of configs) {
    console.log('\n=== ' + label + ' ' + JSON.stringify(dev.viewport));
    const ctx = await browser.newContext({ ...dev });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text()); });
    const cdp = await ctx.newCDPSession(page);
    await page.goto(BASE); await sleep(300);
    const vp = page.viewportSize();

    await page.evaluate(() => {
      window.inspectLeaderboardTable = function () {
        const wrap = document.getElementById('board-wrapper');
        const wr = wrap.getBoundingClientRect();
        const table = document.getElementById('leaderboard-table');
        const tr = table.getBoundingClientRect();
        const vis = getVisibleViewport();
        const visRight = vis.left + vis.width, visBottom = vis.top + vis.height;
        const headers = [...table.querySelectorAll('th')].map((th) => {
          const r = th.getBoundingClientRect();
          return {
            text: th.textContent.trim(),
            w: r.width,
            fullyInWrap: r.left >= wr.left - 1 && r.right <= wr.right + 1,
            fullyInView: r.left >= vis.left - 1 && r.right <= visRight + 1,
            overflowed: th.scrollWidth > th.clientWidth + 1
          };
        });
        const firstScore = table.querySelector('tbody tr td:last-child');
        const sr = firstScore ? firstScore.getBoundingClientRect() : null;
        const score = firstScore ? {
          text: firstScore.textContent.trim(),
          w: sr.width,
          fullyInWrap: sr.left >= wr.left - 1 && sr.right <= wr.right + 1,
          overflowed: firstScore.scrollWidth > firstScore.clientWidth + 1
        } : null;
        const headerTexts = headers.map((h) => h.text);
        const ok = headers.length === 3
          && headerTexts[0] === 'מקום' && headerTexts[1] === 'שם הגולש' && headerTexts[2] === 'ניקוד'
          && headers.every((h) => h.fullyInWrap && h.fullyInView && !h.overflowed)
          && wr.width >= 200
          && tr.width <= wr.width + 1
          && (!score || (score.fullyInWrap && !score.overflowed));
        return { ok, wrapW: wr.width, tableW: tr.width, headers, score };
      };
    });

    const rect = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
    const stage = await rect('#game-container');
    const eps = 1.5;
    const margin = await page.evaluate(() => STAGE_MARGIN);
    const vis = await page.evaluate(() => { const v = getVisibleViewport(); return { l: v.left, t: v.top, w: v.width, h: v.height }; });
    ok(label + ': stage fully inside viewport', stage.l >= -eps && stage.t >= -eps && stage.r <= vp.width + eps && stage.b <= vp.height + eps, JSON.stringify({ stage: [Math.round(stage.w), Math.round(stage.h)], vp: [vp.width, vp.height] }));
    ok(label + ': aspect ratio 8:5 kept', Math.abs(stage.w / stage.h - 1.6) < 0.01);
    ok(label + ': stage centred in visible viewport', Math.abs((stage.l + stage.r) / 2 - (vis.l + vis.w / 2)) < 2 && Math.abs((stage.t + stage.b) / 2 - (vis.t + vis.h / 2)) < 2);
    ok(label + ': stage fully inside VISIBLE viewport with margin',
      stage.l >= vis.l + margin - 1.5 && stage.t >= vis.t + margin - 1.5 && stage.r <= vis.l + vis.w - margin + 1.5 && stage.b <= vis.t + vis.h - margin + 1.5,
      JSON.stringify({ stage, vis, margin }));
    const fillsW = Math.abs(stage.w - (vis.w - 2 * margin)) < 3;
    const fillsH = Math.abs(stage.h - (vis.h - 2 * margin)) < 3;
    ok(label + ': stage fills visible width or height minus margin', fillsW || fillsH, JSON.stringify({ stage: [Math.round(stage.w), Math.round(stage.h)], vis: [vis.w, vis.h], margin }));
    const portrait = vis.h > vis.w;
    const hintVisible = await page.evaluate(() => getComputedStyle(document.getElementById('rotate-hint')).display !== 'none');
    const scale = await page.evaluate(() => stageScale);
    ok(label + ': rotate hint only when portrait & cramped', hintVisible === (portrait && scale < 0.7), `scale=${scale.toFixed(2)} hint=${hintVisible}`);
    const touchTxt = await page.evaluate(() => { const e = document.getElementById('touch-instructions'); return getComputedStyle(e).display !== 'none' ? e.textContent : null; });
    ok(label + ': touch instructions visible on start screen', touchTxt && touchTxt.includes('גררו'));
    // tap-target sizes (physical px)
    const targets = await page.evaluate(() => [...document.querySelectorAll('#start-screen button, #player-name')].map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.textContent.trim(), Math.round(r.height)]; }));
    const minH = Math.min(...targets.map((t) => t[1]));
    ok(label + ': start-screen targets >= 44px', minH >= 43, JSON.stringify(targets));
    // everything of the start screen fits inside the stage
    const fits = await page.evaluate(() => { const o = document.getElementById('start-screen').getBoundingClientRect(); return [...document.querySelectorAll('#start-screen > *')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= o.top - 1 && r.bottom <= o.bottom + 1; }); });
    ok(label + ': start-screen content fits the stage', fits);
    await page.screenshot({ path: `${OUT}/${label}-1-start.png` });

    // start game by tapping the button
    const sb = await page.evaluate(() => { const r = document.querySelector('#start-screen button').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.touchscreen.tap(sb[0], sb[1]); await sleep(400);
    ok(label + ': tapping start begins the game', await page.evaluate(() => gameState === 'PLAYING'));
    await page.evaluate(() => { triggerSharkAttack = () => {}; buoys = []; }); // keep the test deterministic
    const cv = await rect('#gameCanvas'); const cx = cv.l + cv.w / 2, cy = cv.t + cv.h / 2;
    const touch = (type, x, y, id = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id }] });

    // drag right -> player moves right
    const px0 = await page.evaluate(() => player.x);
    await touch('touchStart', cx - 40, cy); await sleep(30);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', cx - 40 + i * 14, cy); await sleep(20); }
    await sleep(250);
    const steerR = await page.evaluate(() => [touchSteer, player.x]);
    ok(label + ': drag right steers right', steerR[0] === 1 && steerR[1] > px0 + 20, `touchSteer=${steerR[0]} x ${Math.round(px0)}->${Math.round(steerR[1])}`);
    await page.screenshot({ path: `${OUT}/${label}-2-playing-drag.png` });
    // reverse drag left
    for (let i = 1; i <= 8; i++) { await touch('touchMove', cx + 44 - i * 14, cy); await sleep(20); }
    await sleep(200);
    const steerL = await page.evaluate(() => touchSteer);
    ok(label + ': drag back left steers left', steerL === -1, 'touchSteer=' + steerL);
    await touch('touchEnd'); await sleep(80);
    ok(label + ': release stops steering', await page.evaluate(() => touchSteer === 0));

    // tap -> jump
    await page.evaluate(() => { player.isGrounded = true; player.vy = 0; });
    await touch('touchStart', cx, cy); await sleep(40); await touch('touchEnd'); await sleep(60);
    ok(label + ': tap jumps', await page.evaluate(() => player.isGrounded === false && player.vy < 0 || player.y < getPlayerFloatPose(0).floatY - 2));
    await sleep(900);
    // swipe up -> jump
    await page.evaluate(() => { player.isGrounded = true; player.vy = 0; });
    await touch('touchStart', cx, cy + 60); await sleep(20);
    for (let i = 1; i <= 5; i++) { await touch('touchMove', cx, cy + 60 - i * 18); await sleep(15); }
    await sleep(40);
    ok(label + ': swipe up jumps', await page.evaluate(() => player.isGrounded === false));
    await touch('touchEnd'); await sleep(900);
    // page does not scroll / zoom during play
    const sc = await page.evaluate(() => [window.scrollX, window.scrollY, visualViewport.scale]);
    ok(label + ': page not scrolled/zoomed after gestures', sc[0] === 0 && sc[1] === 0 && sc[2] === 1, JSON.stringify(sc));

    // trivia modal tap targets
    await page.evaluate(() => { gameState = 'PLAYING'; triggerTrivia(); }); await sleep(300);
    const ans = await page.evaluate(() => [...document.querySelectorAll('.answer-btn')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.height), Math.round(r.width)]; }));
    ok(label + ': trivia answer buttons >= 44px', ans.length === 4 && ans.every((a) => a[0] >= 43 && a[1] >= 44), JSON.stringify(ans));
    const fitsT = await page.evaluate(() => { const o = document.getElementById('trivia-modal').getBoundingClientRect(); return [...document.querySelectorAll('#trivia-modal > *')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= o.top - 1 && r.bottom <= o.bottom + 1; }); });
    ok(label + ': trivia content fits the stage', fitsT);
    await page.screenshot({ path: `${OUT}/${label}-3-trivia.png` });
    const ab = await page.evaluate(() => { const r = document.querySelector('.answer-btn').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.touchscreen.tap(ab[0], ab[1]); await sleep(250);
    ok(label + ': tapping an answer works', await page.evaluate(() => document.getElementById('trivia-feedback').textContent.trim().length > 0));
    await sleep(1800);

    // game over -> save form -> leaderboard
    await page.evaluate(() => { document.getElementById('trivia-modal').classList.add('hidden'); score = 420; playerName = 'גולש אנונימי'; endGame(true); }); await sleep(200);
    const nm = await rect('#save-name');
    ok(label + ': save-name field visible & >= 44px tall', nm.t >= 0 && nm.b <= vp.height && nm.h >= 43, `h=${Math.round(nm.h)}`);
    const fitsE = await page.evaluate(() => { const o = document.getElementById('end-screen').getBoundingClientRect(); return [...document.querySelectorAll('#end-screen > *:not(.hidden)')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= o.top - 1 && r.bottom <= o.bottom + 1; }); });
    ok(label + ': end-screen content fits the stage', fitsE);
    await page.screenshot({ path: `${OUT}/${label}-4-save.png` });
    await page.touchscreen.tap(nm.l + nm.w / 2, nm.t + nm.h / 2); await sleep(500);
    ok(label + ': focused name field still visible', await page.evaluate(() => { const r = document.getElementById('save-name').getBoundingClientRect(); return document.activeElement.id === 'save-name' && r.top >= 0 && r.bottom <= innerHeight; }));
    await page.fill('#save-name', 'דנה ' + label.slice(0, 4)); await page.keyboard.press('Enter'); await sleep(700);
    ok(label + ': saved to leaderboard via API', await page.evaluate(() => !document.getElementById('board-panel').classList.contains('hidden') && document.getElementById('leaderboard-body').textContent.includes('דנה')));
    await page.screenshot({ path: `${OUT}/${label}-5-board.png` });
    const tableOk = await page.evaluate(() => inspectLeaderboardTable());
    ok(label + ': all 3 leaderboard columns fully visible after save', tableOk.ok, JSON.stringify(tableOk));
    const back = await page.evaluate(() => { const r = document.getElementById('board-back-btn').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.height]; });
    ok(label + ': board button >= 44px & inside viewport', back[2] >= 43 && back[1] < vp.height, 'h=' + Math.round(back[2]));
    await page.touchscreen.tap(back[0], back[1]); await sleep(200);
    ok(label + ': back to start screen', await page.evaluate(() => !document.getElementById('start-screen').classList.contains('hidden')));
    // leaderboard button on start screen
    const lb = await page.evaluate(() => { const r = document.querySelector('#start-screen .secondary').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.touchscreen.tap(lb[0], lb[1]); await sleep(600);
    ok(label + ': start-screen leaderboard button opens board', await page.evaluate(() => !document.getElementById('end-screen').classList.contains('hidden') && document.getElementById('leaderboard-body').textContent.includes('דנה')));
    // 20 rows: columns stay fully visible, the list scrolls vertically inside the panel
    const twenty = await page.evaluate(() => {
      const entries = [];
      for (let i = 1; i <= 20; i++) entries.push({ name: i === 1 ? 'בובי' : ('שחקן עם שם ארוך ' + i), score: 200 - i });
      renderLeaderboardTable(entries, 'בובי');
      const r = inspectLeaderboardTable();
      const wrap = document.getElementById('board-wrapper');
      r.scrollsVertically = wrap.scrollHeight > wrap.clientHeight + 2;
      r.noHScroll = wrap.scrollWidth <= wrap.clientWidth + 1;
      const end = document.getElementById('end-screen').getBoundingClientRect();
      const btn = document.getElementById('board-back-btn').getBoundingClientRect();
      const title = document.getElementById('end-title').getBoundingClientRect();
      const vis = getVisibleViewport();
      r.endFits = title.top >= end.top - 1 && btn.bottom <= end.bottom + 1 && btn.bottom <= vis.top + vis.height + 1 && title.top >= vis.top - 1 && btn.bottom <= document.getElementById("game-container").getBoundingClientRect().bottom + 1;
      return r;
    });
    ok(label + ': 20-row board keeps all columns visible, scrolls vertically, no horizontal clip', twenty.ok && twenty.scrollsVertically && twenty.noHScroll, JSON.stringify(twenty));
    ok(label + ': end-screen title, board and button all fit in the stage and visible viewport', twenty.endFits, JSON.stringify(twenty));
    await page.screenshot({ path: `${OUT}/${label}-6-board-from-start.png` });

    // orientation change / resize refit
    await page.setViewportSize({ width: vp.height, height: vp.width }); await sleep(400);
    const s2 = await rect('#game-container'); const v2 = { width: vp.height, height: vp.width };
    ok(label + ': refits after rotation', s2.l >= -eps && s2.t >= -eps && s2.r <= v2.width + eps && s2.b <= v2.height + eps && Math.abs(s2.w / s2.h - 1.6) < 0.01, `${Math.round(s2.w)}x${Math.round(s2.h)} in ${v2.width}x${v2.height}`);
    await page.screenshot({ path: `${OUT}/${label}-7-rotated.png` });

    ok(label + ': no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // desktop regression: keyboard, no touch UI, no upscaling
  console.log('\n=== desktop 1280x800 (keyboard)');
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const dp = await dctx.newPage(); const derr = []; dp.on('pageerror', (e) => derr.push(String(e)));
  await dp.goto(BASE); await sleep(300);
  const ds = await dp.evaluate(() => { const r = document.getElementById('game-container').getBoundingClientRect(); return [r.width, r.height, getComputedStyle(document.getElementById('touch-instructions')).display, document.body.classList.contains('touch')]; });
  ok('desktop: stage stays 800x500, no touch hint', ds[0] === 800 && ds[1] === 500 && ds[2] === 'none' && ds[3] === false, JSON.stringify(ds));
  await dp.click('#start-screen button'); await sleep(300);
  await dp.evaluate(() => { triggerSharkAttack = () => {}; buoys = []; });
  const x0 = await dp.evaluate(() => player.x);
  await dp.keyboard.down('ArrowRight'); await sleep(300); await dp.keyboard.up('ArrowRight');
  const x1 = await dp.evaluate(() => player.x); ok('desktop: ArrowRight moves player', x1 > x0 + 10, `${Math.round(x0)}->${Math.round(x1)}`);
  await dp.keyboard.down('ArrowLeft'); await sleep(300); await dp.keyboard.up('ArrowLeft');
  ok('desktop: ArrowLeft moves player', await dp.evaluate((v) => player.x < v - 10, x1));
  await dp.evaluate(() => { player.isGrounded = true; player.vy = 0; }); await dp.keyboard.press('Space'); await sleep(40);
  ok('desktop: Space jumps', await dp.evaluate(() => player.isGrounded === false));
  await dp.screenshot({ path: `${OUT}/desktop-playing.png` });
  // small desktop window shrinks to fit
  await dp.setViewportSize({ width: 600, height: 400 }); await sleep(200);
  const small = await dp.evaluate(() => { const r = document.getElementById('game-container').getBoundingClientRect(); return [r.width, r.height, r.left, r.top]; });
  ok('desktop: small window shrinks stage to fit', small[0] <= 600.5 && small[1] <= 400.5 && small[2] >= -1 && small[3] >= -1, JSON.stringify(small.map(Math.round)));
  ok('desktop: no page errors', derr.length === 0, derr.join('|'));
  await dctx.close();

  await browser.close(); srv.close();
  const failed = results.filter((r) => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

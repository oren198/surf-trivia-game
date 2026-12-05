// jsdom unit tests for scaling math + gesture state machine (pointer events synthesised)
const { JSDOM } = require('jsdom'); const fs = require('fs'); const assert = require('assert');
const html = fs.readFileSync(require('path').join(__dirname, '..', '..', 'index.html'), 'utf8');
(async () => {
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/',
    beforeParse(w) {
      Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, set(v) { this.textContent = v; } });
      w.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
      w.fetch = async () => ({ ok: true, json: async () => ({ entries: [] }) });
      w.HTMLElement.prototype.setPointerCapture = () => {};
      w.matchMedia = () => ({ matches: false });
    } });
  const w = dom.window, d = w.document, ev = (c) => w.eval(c);
  await new Promise((r) => setTimeout(r, 30));

  // scaling math
  assert.strictEqual(ev('computeStageScale(1600,1000,false)'), 1, 'desktop never upscales');
  assert.strictEqual(ev('computeStageScale(400,1000,false)'), 0.5);
  assert.ok(Math.abs(ev('computeStageScale(844,390,true)') - 0.78) < 1e-9, 'phone landscape');
  assert.ok(Math.abs(ev('computeStageScale(390,844,true)') - 0.4875) < 1e-9, 'phone portrait');
  assert.ok(Math.abs(ev('computeStageScale(1180,820,true)') - 1.475) < 1e-9, 'tablet landscape upscales');
  assert.strictEqual(ev('computeStageScale(10000,10000,true)'), 2.5);
  // Android landscape with toolbars: visible ~915x360, minus 12px margin each side
  assert.strictEqual(ev('STAGE_MARGIN'), 12);
  const androidAvailW = 915 - 24, androidAvailH = 360 - 24;
  const androidScale = ev('computeStageScale(' + androidAvailW + ',' + androidAvailH + ',true)');
  assert.ok(Math.abs(androidScale - Math.min(androidAvailW / 800, androidAvailH / 500)) < 1e-9, 'android visible 915x360 with margin');
  assert.ok(500 * androidScale <= 360 - 24 + 1e-6, 'scaled stage shorter than visible minus margins');
  // getVisibleViewport prefers visualViewport over innerHeight
  ev(`Object.defineProperty(window, 'visualViewport', { configurable: true, value: { width: 915, height: 360, offsetTop: 24, offsetLeft: 0 } })`);
  ev('window.innerWidth=915; window.innerHeight=412;');
  const vis = ev('({...getVisibleViewport()})');
  assert.strictEqual(vis.left,0); assert.strictEqual(vis.top,24); assert.strictEqual(vis.width,915); assert.strictEqual(vis.height,360);
  ev('fitStage()');
  const bodyBox = ev("({t:document.body.style.top,h:document.body.style.height,s:stageScale})");
  assert.strictEqual(bodyBox.t, '0px');
  assert.strictEqual(bodyBox.h, '360px');
  assert.ok(Math.abs(bodyBox.s - androidScale) < 1e-9, 'fitStage uses visualViewport minus margin, not innerHeight');
  // keyboard shift
  assert.strictEqual(ev('computeKeyboardShift({top:100,bottom:150},0,400)'), 0, 'visible: no shift');
  const sh = ev('computeKeyboardShift({top:300,bottom:350},0,200)'); // keyboard hides lower part
  assert.ok(sh < 0 && 325 + sh === 100, 'input moved to centre of visible area: ' + sh);
  assert.ok(ev('computeKeyboardShift({top:-40,bottom:10},0,400)') > 0, 'shift down when above visible area');

  // touch hint only in touch mode
  const cs = (el) => w.getComputedStyle(el).display;
  d.body.classList.remove('touch'); assert.strictEqual(cs(d.getElementById('touch-instructions')), 'none');
  d.body.classList.add('touch'); assert.strictEqual(cs(d.getElementById('touch-instructions')), 'block');
  assert.ok(d.getElementById('touch-instructions').textContent.includes('גררו'));

  // gestures
  const canvas = d.getElementById('gameCanvas');
  const pe = (type, id, x, y, t) => { const e = new w.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y }); Object.defineProperty(e, 'timeStamp', { value: t }); canvas.dispatchEvent(e); };
  w.startGame(); await new Promise((r) => setTimeout(r, 10));
  ev("gameState='PLAYING'; player.isGrounded=true; player.vy=0");
  const grounded = () => ev('player.isGrounded'), steer = () => ev('touchSteer');
  // drag right / left / back to centre
  pe('pointerdown', 1, 100, 300, 0); pe('pointermove', 1, 105, 300, 10); assert.strictEqual(steer(), 0, 'inside deadzone');
  pe('pointermove', 1, 140, 300, 20); assert.strictEqual(steer(), 1);
  pe('pointermove', 1, 300, 300, 30); assert.strictEqual(steer(), 1, 'long drag keeps steering');
  pe('pointermove', 1, 280, 300, 40); pe('pointermove', 1, 250, 300, 50); assert.strictEqual(steer(), -1, 'quick reverse via trailing anchor');
  assert.strictEqual(grounded(), true, 'horizontal drag does not jump');
  pe('pointerup', 1, 250, 300, 60); assert.strictEqual(steer(), 0, 'release stops'); assert.strictEqual(grounded(), true, 'drag then release is not a tap');
  // tap = jump
  pe('pointerdown', 2, 200, 300, 1000); pe('pointerup', 2, 202, 301, 1100); assert.strictEqual(grounded(), false, 'tap jumps');
  ev('player.isGrounded=true;player.vy=0');
  // long press is not a tap
  pe('pointerdown', 3, 200, 300, 2000); pe('pointerup', 3, 200, 300, 2600); assert.strictEqual(grounded(), true, 'long press no jump');
  // swipe up = jump (once)
  pe('pointerdown', 4, 200, 400, 3000); pe('pointermove', 4, 202, 350, 3030); assert.strictEqual(grounded(), false, 'swipe up jumps');
  ev('player.isGrounded=true;player.vy=0'); pe('pointermove', 4, 202, 300, 3060); assert.strictEqual(grounded(), true, 'only one jump per swipe');
  pe('pointerup', 4, 202, 300, 3100); assert.strictEqual(grounded(), true, 'swipe end is not a tap');
  // second finger tap while first drags
  pe('pointerdown', 5, 100, 300, 4000); pe('pointermove', 5, 150, 300, 4010); assert.strictEqual(steer(), 1);
  pe('pointerdown', 6, 600, 300, 4020); pe('pointerup', 6, 600, 300, 4060); assert.strictEqual(grounded(), false, 'second finger tap jumps');
  assert.strictEqual(steer(), 1, 'first finger still steering'); pe('pointercancel', 5, 150, 300, 4100); assert.strictEqual(steer(), 0);
  // mouse pointer ignored
  const m = new w.Event('pointerdown', { bubbles: true, cancelable: true }); Object.assign(m, { pointerId: 9, pointerType: 'mouse', clientX: 1, clientY: 1 }); canvas.dispatchEvent(m);
  // steering actually moves the player in update()
  ev('player.isGrounded=true; player.x=300; touchSteer=1'); const x0 = ev('player.x'); ev('update(0.016)'); assert.ok(ev('player.x') > x0, 'touchSteer moves player right');
  ev('touchSteer=-1'); const x1 = ev('player.x'); ev('update(0.016)'); assert.ok(ev('player.x') < x1, 'touchSteer moves player left');
  ev('touchSteer=0'); // keyboard still works
  w.dispatchEvent(Object.assign(new w.Event('keydown'), { code: 'ArrowRight' })); const x2 = ev('player.x'); ev('update(0.016)'); assert.ok(ev('player.x') > x2, 'keyboard right still works');
  w.dispatchEvent(Object.assign(new w.Event('keyup'), { code: 'ArrowRight' }));
  ev('player.isGrounded=true;player.vy=0'); w.dispatchEvent(Object.assign(new w.Event('keydown'), { code: 'Space' })); assert.strictEqual(grounded(), false, 'keyboard jump still works');
  // not jumping outside PLAYING
  ev("gameState='GAMEOVER'; player.isGrounded=true"); ev('tryJump()'); assert.strictEqual(grounded(), true);
  console.log('UNIT TESTS PASSED'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';
{
const $ = id => document.getElementById(id);
const framed = (() => { try { return self !== top; } catch { return true; } })();
// libretro joypad bit numbers
const BIT = {B: 0, Y: 1, SELECT: 2, START: 3, UP: 4, DOWN: 5, LEFT: 6, RIGHT: 7, A: 8, X: 9, L: 10, R: 11};
const bit = k => 1 << BIT[k];

/* ---------- storage: IndexedDB, falling back to memory if blocked ---------- */
let dbp;
const mem = new Map();
const openDb = () => dbp ||= new Promise((ok, no) => {
  const q = indexedDB.open('pocket16', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('kv');
  q.onsuccess = () => ok(q.result);
  q.onerror = () => no(q.error);
});
async function store(mode, fn) {
  const db = await openDb();
  return new Promise((ok, no) => {
    const t = db.transaction('kv', mode), q = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(q && q.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
let storageOk = true;
const get = async k => { try { return await store('readonly', s => s.get(k)); } catch { return mem.get(k); } };
const put = async (k, v) => {
  try { await store('readwrite', s => s.put(v, k)); return true; }
  catch { storageOk = false; mem.set(k, v); return false; }
};
const del = async k => { mem.delete(k); try { await store('readwrite', s => s.delete(k)); } catch {} };

const opt = {sound: true, run: false, smooth: false, tv: true, size: 100};
try { Object.assign(opt, JSON.parse(localStorage.getItem('pocket16'))); } catch {}
const saveOpt = () => { try { localStorage.setItem('pocket16', JSON.stringify(opt)); } catch {} };

/* ---------- opening files ---------- */
const isRom = n => /\.(sfc|smc|swc|fig)$/i.test(n) && !/(^|\/)(__MACOSX|\._)/.test(n);
async function unzip(buf) {
  const v = new DataView(buf), u = new Uint8Array(buf);
  let e = u.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw Error('That zip file is damaged.');
  let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n--;) {
    const nl = v.getUint16(p + 28, true), name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl));
    if (isRom(name)) {
      const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), h = v.getUint32(p + 42, true);
      const at = h + 30 + v.getUint16(h + 26, true) + v.getUint16(h + 28, true);
      const raw = u.slice(at, at + size);
      if (how === 0) return {name, data: raw};
      if (how !== 8) throw Error('That zip uses a compression type this player can’t read.');
      if (!self.DecompressionStream) throw Error('Update to iOS 16.4 for zip files, or unzip it in Files first.');
      const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return {name, data: new Uint8Array(await new Response(s).arrayBuffer())};
    }
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  throw Error('No .sfc or .smc game inside that zip.');
}
async function hash(d) {
  let h = 0x811c9dc5, g = 0x1234567;
  for (let i = 0; i < d.length; i++) { h = Math.imul(h ^ d[i], 0x01000193); g = Math.imul(g + d[i], 0x9E3779B1) ^ (g >>> 13); }
  return (h >>> 0).toString(16) + (g >>> 0).toString(16);
}
async function addFile(file) {
  audioStart(); // still inside the person's gesture on most browsers
  $('msg').textContent = 'Opening…';
  try {
    const buf = await file.arrayBuffer(), u = new Uint8Array(buf);
    const zip = u[0] === 0x50 && u[1] === 0x4b;
    if (!zip && !isRom(file.name)) throw Error('Choose a .zip, .sfc or .smc file.');
    const f = zip ? await unzip(buf) : {name: file.name, data: u};
    if (f.data.length < 32768) throw Error('That file is too small to be a game.');
    const id = await hash(f.data);
    const title = f.name.split('/').pop().replace(/\.\w+$/, '').replace(/\s*\[.*?\]/g, '');
    const list = (await get('games')) || [];
    if (!list.some(g => g.id === id)) list.unshift({id, title, at: Date.now()});
    await put('rom:' + id, f.data);
    await put('games', list);
    navigator.storage?.persist?.().catch(() => {});
    await play(id);
  } catch (e) { $('msg').textContent = e.message || 'Could not open that file.'; }
}

/* ---------- emulator core ---------- */
let core, game = null, timer = 0, paused = true, raf = 0;
const canvas = $('screen'), cx = canvas.getContext('2d', {alpha: false});
const coreReady = () => core ||= SnesCore().then(m => { m._core_init(); return m; });
let M;
function withBytes(data, fn) {
  const p = M._malloc(data.length);
  M.HEAPU8.set(data, p);
  try { return fn(p, data.length); } finally { M._free(p); }
}
const sram = () => { const n = M._core_sram_size(), p = M._core_sram(); return n && p ? M.HEAPU8.subarray(p, p + n) : null; };
function snapshot() {
  const n = M._core_state_size(), p = M._malloc(n);
  try { return M._core_state_save(p, n) ? M.HEAPU8.slice(p, p + n) : null; } finally { M._free(p); }
}
const restore = d => withBytes(d, (p, n) => M._core_state_load(p, n));

async function play(id) {
  $('msg').textContent = 'Starting…';
  audioStart();
  try { M = await coreReady(); } catch (e) { core = null; throw Error('The emulator could not start in this browser.'); }
  const rom = await get('rom:' + id);
  if (!rom) throw Error('That game is no longer stored here. Open its file again.');
  if (!withBytes(rom, (p, n) => M._core_load(p, n))) throw Error('This file is not a game the emulator can run.');
  const s = await get('sram:' + id), mem = sram();
  if (s && mem) mem.set(s.subarray(0, mem.length));
  const auto = await get('state:' + id + ':auto');
  const resumed = auto && restore(auto.data);
  game = {id, fps: M._core_fps(), rate: M._core_rate(), sram: mem && mem.slice()};
  sound?.setRate(game.rate);
  fast = false;
  $('msg').textContent = '';
  $('home').hidden = true; $('play').hidden = false; document.body.classList.add('playing');
  resume();
  toast(resumed ? 'Picked up where you left off' : storageOk ? '' : 'Saving is off in this browser');
}

/* ---------- frame loop: the game's own rate (50 or 60 Hz), whatever the display does ---------- */
let last = 0, owed = 0, fast = false, frames = 0, img = null;
function draw() {
  const w = M._core_w(), h = M._core_h();
  if (!img || img.width !== w || img.height !== h) {
    canvas.width = w; canvas.height = h; img = cx.createImageData(w, h); fit();
  }
  const p = M._core_fb();
  img.data.set(M.HEAPU8.subarray(p, p + w * h * 4));
  cx.putImageData(img, 0, 0);
}
function tick(now) {
  if (paused) return;
  raf = requestAnimationFrame(tick);
  const step = 1000 / (game.fps * (fast ? 2 : 1));
  owed += Math.min(now - last, 100); last = now;
  // On a display close to the game's own rate, lock to it rather than beat against it.
  let ran = 0;
  readGamepad();
  while (owed >= step - 0.5 && ran < 8) {
    M._core_run(buttons());
    owed -= step; ran++; frames++;
    const n = M._core_audio_n();
    if (sound && opt.sound && n && !(fast && frames & 1)) {
      const a = M._core_audio() >> 1;
      sound.push(M.HEAP16.slice(a, a + n * 2));
    }
  }
  if (ran === 8) owed = 0;
  if (ran) draw();
}
function resume() {
  if (!game) return;
  paused = false; last = performance.now(); owed = 0;
  touchMask = 0; keyMask = 0;
  audioStart(); fit();
  cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
  clearInterval(timer); timer = setInterval(saveSram, 3000);
}
function pause() { paused = true; cancelAnimationFrame(raf); clearInterval(timer); sound?.flush(); }

/* ---------- saves ---------- */
async function saveSram() {
  const now = game && sram();
  if (!now || !game.sram) return;
  if (now.every((b, i) => b === game.sram[i])) return;
  game.sram = now.slice();
  await put('sram:' + game.id, game.sram);
}
async function autosave() {
  if (!game) return;
  const id = game.id, data = snapshot();
  const thumb = canvas.toDataURL('image/png');
  await Promise.all([saveSram(), data && put('state:' + id + ':auto', {data, at: Date.now()}), put('thumb:' + id, thumb)]);
}
const when = t => new Date(t).toLocaleString([], {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'});
async function drawSlots() {
  const box = $('slots'); 
  const saved = await Promise.all([1, 2, 3].map(n => get(`state:${game.id}:${n}`)));
  box.replaceChildren(...saved.map((s, i) => {
    const row = document.createElement('div'), t = document.createElement('span');
    const sv = document.createElement('button'), ld = document.createElement('button');
    t.textContent = `${i + 1}: ${s ? when(s.at) : 'empty'}`;
    sv.textContent = 'Save'; ld.textContent = 'Load'; ld.disabled = !s;
    sv.setAttribute('aria-label', `Save to slot ${i + 1}`); ld.setAttribute('aria-label', `Load slot ${i + 1}`);
    sv.onclick = async () => {
      const data = snapshot();
      const ok = data && await put(`state:${game.id}:${i + 1}`, {data, at: Date.now()});
      await drawSlots();
      $('menuMsg').textContent = ok ? `Saved to slot ${i + 1}.` : 'Could not store that. It will be lost when this page closes.';
    };
    ld.onclick = () => { if (restore(s.data)) { closeMenu(); toast(`Loaded slot ${i + 1}`); } else $('menuMsg').textContent = 'That state could not be loaded.'; };
    row.append(t, sv, ld);
    return row;
  }));
}
async function openMenu() {
  if (!game || $('menu').open) return;
  pause(); $('menuMsg').textContent = '';
  $('oFast').checked = fast;
  $('menu').showModal();
  await Promise.all([autosave(), drawSlots()]);
}
function closeMenu() { $('menu').close(); }
$('menu').addEventListener('close', () => { if (game) resume(); });
$('menuBtn').onclick = openMenu;
$('resume').onclick = closeMenu;
$('reset').onclick = () => { M._core_reset(); closeMenu(); };
$('quit').onclick = async () => {
  await autosave(); game = null; closeMenu(); pause();
  $('play').hidden = true; $('home').hidden = false; document.body.classList.remove('playing');
  drawGames();
};
$('exp').onclick = async () => {
  const d = sram();
  if (!d) return $('menuMsg').textContent = 'This game has no save memory.';
  const f = new File([d.slice()], 'game-save.srm', {type: 'application/octet-stream'});
  try {
    if (navigator.canShare?.({files: [f]})) await navigator.share({files: [f]});
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f); a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
  } catch (e) { if (e.name !== 'AbortError') $('menuMsg').textContent = 'This browser would not export the file.'; }
};
$('exp').hidden = framed; // embedded pages can't share or download
$('imp').onclick = () => $('savFile').click();
$('savFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const d = new Uint8Array(await f.arrayBuffer()), m = sram();
  if (!m || d.length !== m.length) return $('menuMsg').textContent = 'That save does not fit this game.';
  m.set(d); await saveSram(); M._core_reset(); closeMenu(); toast('Save restored');
};
const leave = () => { if (game && !paused) { autosave(); openMenu(); } };
document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
addEventListener('pagehide', leave);

/* ---------- sound ---------- */
const WORKLET = `registerProcessor('snes',class extends AudioWorkletProcessor{
constructor(){super();this.b=new Float32Array(32768);this.w=0;this.r=0;this.rate=44100;this.go=false;this.port.onmessage=e=>{const d=e.data;
if(d.rate)this.rate=d.rate;else if(d.flush){this.w=this.r=0;this.go=false}else{const s=d,m=16383;if(this.w-this.r+s.length/2>14000)this.r=this.w-3000;
for(let i=0;i<s.length;i+=2){const k=(this.w++&m)*2;this.b[k]=s[i]/32768;this.b[k+1]=s[i+1]/32768}}}}
process(_,[o]){const L=o[0],R=o[1]||L,b=this.b,m=16383,have=this.w-this.r;if(!this.go){if(have<2600)return true;this.go=true}
const st=this.rate/sampleRate*(1+Math.max(-1,Math.min(1,(have-3000)/3000))*.006);
for(let i=0;i<L.length;i++){if(this.w-this.r<2){this.go=false;break}const f=Math.floor(this.r),t=this.r-f,p=(f&m)*2,q=(f+1&m)*2;
L[i]=b[p]+(b[q]-b[p])*t;R[i]=b[p+1]+(b[q+1]-b[p+1])*t;this.r+=st}return true}})`;
let ac, sound;
function audioStart() {
  try {
    if (!ac) {
      if (navigator.audioSession) navigator.audioSession.type = 'playback'; // play even with the ring switch off
      ac = new (self.AudioContext || self.webkitAudioContext)({latencyHint: 'interactive'});
      audioSetup();
    }
    if (ac.state !== 'running') ac.resume().catch(() => {});
  } catch {}
}
async function audioSetup() {
  let rate = game?.rate || 44100;
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], {type: 'text/javascript'}));
    await ac.audioWorklet.addModule(url);
    const n = new AudioWorkletNode(ac, 'snes', {numberOfInputs: 0, outputChannelCount: [2]});
    n.connect(ac.destination);
    sound = {push: a => n.port.postMessage(a, [a.buffer]), flush: () => n.port.postMessage({flush: 1}), setRate: r => n.port.postMessage({rate: r})};
  } catch {
    // Same processor, run on the main thread where worklets are blocked.
    let P;
    new Function('registerProcessor', 'AudioWorkletProcessor', 'sampleRate', WORKLET)((_, c) => P = c, class { port = {}; }, ac.sampleRate);
    const p = new P(), n = ac.createScriptProcessor(1024, 0, 2), send = d => p.port.onmessage({data: d});
    n.onaudioprocess = e => { const o = [e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1)]; o[0].fill(0); o[1].fill(0); p.process(null, [o]); };
    n.connect(ac.destination);
    sound = {push: send, flush: () => send({flush: 1}), setRate: r => send({rate: r}), node: n};
  }
  sound.setRate(game?.rate || rate);
}
// iOS suspends audio after calls, Siri or locking; any touch brings it back.
for (const t of ['touchend', 'pointerup', 'keydown']) addEventListener(t, () => { if (ac && ac.state !== 'running') audioStart(); }, true);

/* ---------- controls ---------- */
let touchMask = 0, keyMask = 0, padMask = 0, hadPad = false;
function buttons() {
  let b = touchMask | keyMask | padMask;
  if (opt.run) b ^= bit('Y'); // held for you; pressing Y lets go
  return b;
}
let zones = null;
const dirs = {dU: 'UP', dD: 'DOWN', dL: 'LEFT', dR: 'RIGHT'};
const keysEl = [...document.querySelectorAll('#pad [data-k]')];
function measure() {
  const r = e => e.getBoundingClientRect();
  zones = {
    d: r($('dpad')), face: r($('face')),
    f: [...document.querySelectorAll('#face i')].map(e => { const q = r(e); return {k: e.dataset.k, x: q.left + q.width / 2, y: q.top + q.height / 2}; }),
    s: keysEl.filter(e => e.tagName === 'DIV').map(e => ({k: e.dataset.k, q: r(e)})),
  };
}
const near = (q, x, y, m) => x > q.left - m && x < q.right + m && y > q.top - m && y < q.bottom + m;
function press(x, y, kind) { // buttons under one finger
  const z = zones;
  if (kind === 'd') {
    const dx = x - (z.d.left + z.d.width / 2), dy = y - (z.d.top + z.d.height / 2), l = Math.hypot(dx, dy);
    if (l < z.d.width * .1) return 0;
    let m = 0;
    if (Math.abs(dx) > l * .42) m |= bit(dx < 0 ? 'LEFT' : 'RIGHT');
    if (Math.abs(dy) > l * .42) m |= bit(dy < 0 ? 'UP' : 'DOWN');
    return m;
  }
  if (kind === 'f') { // a thumb between two neighbours presses both, so run and jump needs one thumb
    const ds = z.f.map(b => ({k: b.k, d: Math.hypot(x - b.x, y - b.y)})).sort((a, b) => a.d - b.d);
    let m = bit(ds[0].k);
    if (ds[1].d - ds[0].d < z.face.width * .17 && ds[1].d < z.face.width * .4) m |= bit(ds[1].k);
    return m;
  }
  const s = z.s.find(s => s.k === kind);
  return s && near(s.q, x, y, 14) ? bit(s.k) : 0;
}
function zoneOf(x, y) {
  const s = zones.s.find(s => near(s.q, x, y, 3)); if (s) return s.k;
  if (near(zones.d, x, y, 26)) return 'd';
  if (near(zones.face, x, y, 22)) return 'f';
  return zones.s.find(s => near(s.q, x, y, 10))?.k || null;
}
const fingers = new Map();
function paint() {
  for (const e of keysEl) e.classList.toggle('on', !!(touchMask & bit(e.dataset.k)));
  for (const d in dirs) $(d).classList.toggle('on', !!(touchMask & bit(dirs[d])));
}
function recompute() {
  let m = 0;
  for (const f of fingers.values()) m |= press(f.x, f.y, f.z);
  if (m !== touchMask) { touchMask = m; paint(); }
}
const pad = $('pad');
function onTouch(e) {
  e.preventDefault();
  if (!zones) measure();
  for (const t of e.changedTouches) {
    if (e.type === 'touchstart') { const z = zoneOf(t.clientX, t.clientY); if (z) fingers.set(t.identifier, {x: t.clientX, y: t.clientY, z}); }
    else if (e.type === 'touchmove') { const f = fingers.get(t.identifier); if (f) { f.x = t.clientX; f.y = t.clientY; } }
    else fingers.delete(t.identifier);
  }
  // Drop fingers iOS lost track of (system gestures can swallow touchend).
  const live = new Set([...e.touches].map(t => t.identifier));
  for (const id of fingers.keys()) if (!live.has(id)) fingers.delete(id);
  recompute();
  if (e.type === 'touchend' && ac && ac.state !== 'running') audioStart();
}
for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) pad.addEventListener(t, onTouch, {passive: false});
// mouse, for trying it on a computer
pad.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') return; measure(); const z = zoneOf(e.clientX, e.clientY); if (z) { fingers.set('m', {x: e.clientX, y: e.clientY, z}); pad.setPointerCapture(e.pointerId); recompute(); } });
pad.addEventListener('pointermove', e => { const f = fingers.get('m'); if (f && e.pointerType === 'mouse') { f.x = e.clientX; f.y = e.clientY; recompute(); } });
for (const t of ['pointerup', 'pointercancel']) pad.addEventListener(t, e => { if (e.pointerType === 'mouse') { fingers.delete('m'); recompute(); } });
for (const t of ['gesturestart', 'dblclick', 'contextmenu']) document.addEventListener(t, e => { if (game) e.preventDefault(); }, {passive: false});

const KEYS = {ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', KeyZ: 'B', KeyX: 'A', KeyA: 'Y', KeyS: 'X', KeyQ: 'L', KeyW: 'R', Enter: 'START', ShiftRight: 'SELECT', ShiftLeft: 'SELECT'};
addEventListener('keydown', e => {
  if (paused || !KEYS[e.code]) { if (!paused && e.code === 'Escape') openMenu(); return; }
  e.preventDefault(); keyMask |= bit(KEYS[e.code]);
});
addEventListener('keyup', e => { if (KEYS[e.code]) keyMask &= ~bit(KEYS[e.code]); });
addEventListener('blur', () => { keyMask = 0; });

const GP = ['B', 'A', 'Y', 'X', 'L', 'R', 'L', 'R', 'SELECT', 'START', , , 'UP', 'DOWN', 'LEFT', 'RIGHT'];
function readGamepad() {
  let g; try { g = [...navigator.getGamepads()].find(g => g && g.connected); } catch {}
  padMask = 0;
  if (g) {
    GP.forEach((k, i) => { if (g.buttons[i]?.pressed) padMask |= bit(k); });
    const [x = 0, y = 0] = g.axes;
    if (x < -.5) padMask |= bit('LEFT'); if (x > .5) padMask |= bit('RIGHT');
    if (y < -.5) padMask |= bit('UP'); if (y > .5) padMask |= bit('DOWN');
  }
  if (!!g !== hadPad) { hadPad = !!g; document.body.classList.toggle('gamepad', hadPad); fit(); }
}

/* ---------- layout ---------- */
function fit() {
  if ($('play').hidden) return;
  const root = document.documentElement.style;
  const land = innerWidth > innerHeight, stage = $('stage');
  const cs = getComputedStyle(stage), W = stage.clientWidth;
  // Controls shrink on small phones so nothing overlaps.
  const room = land ? Math.min(1.1, innerHeight / 330) : Math.min(innerWidth / 372, innerHeight / 700);
  const k = Math.min(opt.size / 100 * Math.min(1, room), land ? (innerHeight - 150) / 176 : (innerWidth - 40) / 336);
  root.setProperty('--k', k.toFixed(3));
  const ratio = opt.tv ? 4 / 3 : 256 / 224;
  let maxH = innerHeight;
  if (!land) maxH = hadPad ? innerHeight - 100 : Math.max(140, $('L').getBoundingClientRect().top - parseFloat(cs.top) - 10);
  const w = Math.min(W, maxH * ratio);
  canvas.style.width = Math.floor(w) + 'px'; canvas.style.height = Math.floor(w / ratio) + 'px';
  zones = null;
}
addEventListener('resize', () => { fit(); setTimeout(fit, 300); });

let tt;
function toast(s) { if (!s) return; $('toast').textContent = s; $('toast').classList.add('on'); clearTimeout(tt); tt = setTimeout(() => $('toast').classList.remove('on'), 2200); }

/* ---------- options ---------- */
const bind = (id, k, after) => { const e = $(id); e.checked = opt[k]; e.onchange = () => { opt[k] = e.checked; saveOpt(); after?.(); }; };
const smooth = () => document.body.classList.toggle('smooth', opt.smooth);
bind('oSound', 'sound', () => sound?.flush()); bind('oRun', 'run'); bind('oSmooth', 'smooth', smooth); bind('oTv', 'tv', fit);
$('oFast').onchange = e => { fast = e.target.checked; };
$('oSize').value = opt.size; $('oSize').oninput = e => { opt.size = +e.target.value; saveOpt(); fit(); };
smooth();

/* ---------- launcher ---------- */
async function drawGames() {
  const list = (await get('games')) || [];
  const thumbs = await Promise.all(list.map(g => get('thumb:' + g.id)));
  $('openText').textContent = list.length ? 'Open another game' : 'Open a game file';
  $('games').replaceChildren(...list.map((g, i) => {
    const li = document.createElement('li'), p = document.createElement('button'), d = document.createElement('button');
    const pic = document.createElement(thumbs[i] ? 'img' : 'span'), txt = document.createElement('span'), b = document.createElement('b'), s = document.createElement('small');
    if (thumbs[i]) { pic.src = thumbs[i]; pic.alt = ''; } else pic.className = 'ph';
    b.textContent = g.title; s.textContent = thumbs[i] ? 'Tap to continue' : 'Tap to play';
    txt.append(b, s); p.className = 'p'; p.append(pic, txt);
    p.onclick = () => play(g.id).catch(e => { $('msg').textContent = e.message; });
    d.className = 'd'; d.textContent = 'Remove'; d.setAttribute('aria-label', 'Remove ' + g.title);
    d.onclick = async () => {
      if (d.textContent === 'Remove') { d.textContent = 'Delete game and saves?'; setTimeout(() => { d.textContent = 'Remove'; }, 4000); return; }
      await put('games', ((await get('games')) || []).filter(x => x.id !== g.id));
      for (const k of ['rom:' + g.id, 'sram:' + g.id, 'thumb:' + g.id, ...['auto', 1, 2, 3].map(n => `state:${g.id}:${n}`)]) await del(k);
      drawGames();
    };
    li.append(p, d);
    return li;
  }));
}
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) addFile(f); };
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('install').hidden = framed || !ios || navigator.standalone === true;
drawGames();
coreReady().catch(() => { core = null; });
if (!framed && 'serviceWorker' in navigator && /^https?:/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
}

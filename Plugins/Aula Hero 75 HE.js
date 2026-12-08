export function Name() { return 'AULA Hero 75 HE - Auto Start v37 + Lightbox'; }
export function Publisher() { return 'magichornet438 (adapted draft)'; }
export function VendorId() { return 0x372E; }
export function ProductId() { return [0x103E, 0x106C]; } // USB (0x103E) y Dongle (0x106C)
export function Type() { return 'hid'; }
export function Size() { return [36, 7]; } // Fila 0: 36 LEDs Lightbox | Filas 1..6: 81 teclas
export function DefaultPosition() { return [100, 30]; }
export function DefaultScale() { return 5; }

const KEY_COUNT = 81;
const LIGHTBOX_COUNT = 36;
const TOTAL_LEDS = KEY_COUNT + LIGHTBOX_COUNT; // 117 LEDs
const FRAME_PACKETS = 9; // 9 * 56 = 504 bytes (126 registros de 4 bytes)
const BUFFER_BYTES = FRAME_PACKETS * 56; // 504

// 81 teclas según Layout hero 75 he.jpg (filas desplazadas a y = 1..6 y x escalado ~36/16)
const names = [
  // Fila 1 del lienzo (fila 0 del teclado)
  "Esc", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "Print", "Insert", "Delete",
  // Fila 2 del lienzo (fila 1 del teclado)
  "` ~", "1 !", "2 @", "3 #", "4 $", "5 %", "6 ^", "7 &", "8 *", "9 (", "0 )", "- _", "= +", "Backspace", "Home",
  // Fila 3 del lienzo (fila 2 del teclado)
  "Tab", "Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "[ {", "] }", "\\ |", "End",
  // Fila 4 del lienzo (fila 3 del teclado)
  "Caps Lock", "A", "S", "D", "F", "G", "H", "J", "K", "L", "; :", "' \"", "Enter", "PgUp",
  // Fila 5 del lienzo (fila 4 del teclado)
  "L-Shift", "Z", "X", "C", "V", "B", "N", "M", ", <", ". >", "/ ?", "R-Shift", "Up", "PgDn",
  // Fila 6 del lienzo (fila 5 del teclado)
  "L-Ctrl", "Super", "L-Alt", "Space", "R-Alt", "Fn", "R-Ctrl", "Left", "Down", "Right"
];

const positions = [
  // Fila 1 (y = 1)
  [0,1],[2,1],[5,1],[7,1],[9,1],[11,1],[14,1],[16,1],[18,1],[20,1],[23,1],[25,1],[27,1],[29,1],[32,1],[34,1],
  // Fila 2 (y = 2)
  [0,2],[2,2],[5,2],[7,2],[9,2],[11,2],[14,2],[16,2],[18,2],[20,2],[23,2],[25,2],[27,2],[30,2],[34,2],
  // Fila 3 (y = 3)
  [0,3],[3,3],[5,3],[7,3],[9,3],[11,3],[14,3],[16,3],[18,3],[20,3],[23,3],[25,3],[27,3],[30,3],[34,3],
  // Fila 4 (y = 4)
  [0,4],[3,4],[5,4],[7,4],[9,4],[11,4],[14,4],[16,4],[18,4],[20,4],[23,4],[25,4],[29,4],[34,4],
  // Fila 5 (y = 5)
  [0,5],[4,5],[6,5],[8,5],[10,5],[13,5],[15,5],[17,5],[19,5],[21,5],[24,5],[28,5],[32,5],[34,5],
  // Fila 6 (y = 6)
  [0,6],[3,6],[6,6],[13,6],[21,6],[24,6],[27,6],[29,6],[32,6],[34,6]
];

// PLACEHOLDERS: Ajustar con los LED IDs reales del firmware del Hero 75 HE
const ledIDs = Array.from({ length: KEY_COUNT }, (_, i) => i);
const lightboxLedIDs = Array.from({ length: LIGHTBOX_COUNT }, (_, i) => KEY_COUNT + i);

export function LedNames() { return names; }
export function LedPositions() { return positions; }
export function Validate(ep) {
  return ep.interface === 2 && ep.usage_page === 0xFF68 && ep.usage === 0x0061;
}

const OFF = 'OFF - no USB writes (select first)';
const LIVE = 'LIVE - follow SignalRGB effects (no time limit)';
const STARTUP_SETTLE_MS = 3000;
const MIN_FRAME_START_MS = 70;
const STATIC_KEEPALIVE_MS = 750;
const MAX_FRAME_WATCHDOG_MS = 350;

export function ControllableParameters() {
  return [
    {
      property: 'syncMode',
      label: 'AULA RGB mode - LIVE auto-starts on boot',
      type: 'combobox',
      values: [OFF, LIVE],
      default: LIVE
    },
    {
      property: 'lightboxMode',
      label: 'Lightbox mode',
      type: 'combobox',
      values: ['Follow Canvas', 'Solid', 'Off'],
      default: 'Follow Canvas'
    },
    {
      property: 'lightboxColor',
      label: 'Lightbox solid color',
      type: 'color',
      default: '#00ffff'
    },
    {
      property: 'lightboxReverse',
      label: 'Reverse Lightbox direction',
      type: 'boolean',
      default: false
    }
  ];
}

let previousMode = null, phase = 'idle', lastFrameStart = 0, lastFrame = null;
let frames = 0, packets = 0, healthFrames = 0, healthPackets = 0, healthAt = 0;
let shutdown = false, firstAck = false, faulted = false, startupAt = 0;
let keepalives = 0;

function log(s) { device.log('[HERO75HE-v37-LB] ' + s, { toFile: true }); }
function resetCounts(now) {
  frames = 0; packets = 0; healthFrames = 0; healthPackets = 0; healthAt = now;
  lastFrame = null; lastFrameStart = 0; firstAck = false; keepalives = 0;
}

export function Initialize() {
  previousMode = null; phase = 'idle'; shutdown = false; faulted = false;
  startupAt = Date.now(); resetCounts(startupAt);
  device.setName('AULA Hero 75 HE (Auto Start v37 + Lightbox)');
  log('Boot: LIVE auto-start enabled if selected. Wait 3000ms before first RGB packet.');
}

export function onsyncModeChanged() { log('Control requested: ' + String(syncMode)); }

function stop(reason) {
  if (phase === 'running') {
    log('STOP: ' + reason + '; USB WRITES DISABLED and SAFETY LOCKED until device/plugin restart.');
  }
  faulted = true; phase = 'stopped'; lastFrame = null;
}

function clamp(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error('Bad RGB sample');
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex) {
  const clean = String(hex || '#000000').replace('#', '');
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function samplePacked() {
  if (
    names.length !== KEY_COUNT ||
    positions.length !== KEY_COUNT ||
    ledIDs.length !== KEY_COUNT ||
    lightboxLedIDs.length !== LIGHTBOX_COUNT
  ) {
    throw new Error('Invalid key or lightbox map');
  }

  const f = new Array(BUFFER_BYTES).fill(0);

  // 1) 81 teclas
  for (let k = 0; k < KEY_COUNT; k++) {
    const c = device.color(positions[k][0], positions[k][1]);
    if (!c || c.length < 3) throw new Error('SignalRGB color missing for ' + names[k]);
    const j = 4 * k;
    f[j] = ledIDs[k];
    f[j + 1] = clamp(c[0]);
    f[j + 2] = clamp(c[1]);
    f[j + 3] = clamp(c[2]);
  }

  // 2) 36 LEDs lineales de la Lightbox (fila y = 0, columnas x = 0..35)
  const solidRgb = hexToRgb(lightboxColor);
  for (let i = 0; i < LIGHTBOX_COUNT; i++) {
    const canvasX = lightboxReverse ? (LIGHTBOX_COUNT - 1 - i) : i;
    let c;

    if (lightboxMode === 'Off') {
      c = [0, 0, 0];
    } else if (lightboxMode === 'Solid') {
      c = solidRgb;
    } else {
      c = device.color(canvasX, 0);
      if (!c || c.length < 3) throw new Error('SignalRGB color missing for Lightbox LED ' + i);
    }

    const idx = KEY_COUNT + i;
    const j = 4 * idx;
    f[j] = lightboxLedIDs[i];
    f[j + 1] = clamp(c[0]);
    f[j + 2] = clamp(c[1]);
    f[j + 3] = clamp(c[2]);
  }

  // 3) Rellenar los 9 registros restantes (117..125) con el último LED válido
  const totalRecords = BUFFER_BYTES / 4; // 126
  const lastSrc = (TOTAL_LEDS - 1) * 4;
  for (let extra = 0; extra < totalRecords - TOTAL_LEDS; extra++) {
    const dst = (TOTAL_LEDS + extra) * 4;
    for (let b = 0; b < 4; b++) f[dst + b] = f[lastSrc + b];
  }

  return f;
}

function sameFrame(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function makePacket(f, block) {
  const off = block * 56;
  const isLast = block === FRAME_PACKETS - 1 ? 1 : 0;
  const p = [0, 0xAA, 0x32, 0x38, off & 255, (off >> 8) & 255, 0, isLast, 0, ...f.slice(off, off + 56)];
  if (p.length !== 65) throw new Error('HID packet length mismatch');
  return p;
}

function sendVerified(p) {
  device.write(p, 65);
  const raw = device.read([0], 65, 75);
  const a = raw && typeof raw.length === 'number' ? Array.from(raw) : [];
  const s = a[0] === 0x55 ? 0 : (a[0] === 0 && a[1] === 0x55 ? 1 : -1);
  if (s < 0 || a.length < s + 64) throw new Error('USB ACK absent/short');
  for (let j = 1; j < 64; j++) if (a[s + j] !== p[j + 1]) throw new Error('USB ACK mismatch @' + j);
  if (!firstAck) { firstAck = true; log('First complete packet ACK echo verified'); }
  packets++; healthPackets++;
}

function report(now, final) {
  const elapsed = now - healthAt;
  if (elapsed < 10000 && !final) return;
  if (elapsed > 0) {
    log('HEALTH: ' + (healthFrames * 1000 / elapsed).toFixed(2) +
      ' complete frames/s; ' + (healthPackets * 1000 / elapsed).toFixed(1) +
      ' ACKed packets/s; ' + frames + ' complete frames, ' + packets +
      ' packets total; ' + keepalives + ' static keepalive frames.');
  }
  healthAt = now; healthFrames = 0; healthPackets = 0;
}

export function Render() {
  if (shutdown) { device.pause(100); return; }
  const mode = syncMode;
  if (mode !== previousMode) {
    previousMode = mode;
    if (mode === OFF) {
      phase = faulted ? 'stopped' : 'idle'; lastFrame = null;
      log('OFF: USB writes disabled.');
    } else if (faulted) {
      phase = 'stopped';
      log('SAFETY LOCK: prior USB or sampling failure; restart plugin after checking keyboard');
    } else if (mode === LIVE) {
      phase = 'waiting'; resetCounts(Date.now());
      log('LIVE selected; waiting for startup settle before first packet.');
    } else { phase = 'idle'; log('Unknown mode; no writes'); }
  }
  if (phase === 'waiting' && mode === LIVE) {
    const remaining = STARTUP_SETTLE_MS - (Date.now() - startupAt);
    if (remaining > 0) { device.pause(Math.min(100, Math.max(1, remaining))); return; }
    phase = 'running'; resetCounts(Date.now());
    log('START: automatic LIVE sync active.');
  }
  if (phase !== 'running' || mode !== LIVE) { device.pause(100); return; }

  try {
    const now = Date.now();
    if (lastFrameStart && now - lastFrameStart < MIN_FRAME_START_MS) {
      device.pause(Math.min(5, Math.max(1, MIN_FRAME_START_MS - (now - lastFrameStart)))); return;
    }
    const f = samplePacked();
    const unchanged = sameFrame(f, lastFrame);
    if (unchanged && now - lastFrameStart < STATIC_KEEPALIVE_MS) {
      report(now, false); device.pause(8); return;
    }
    const started = Date.now(); lastFrameStart = started;
    for (let b = 0; b < FRAME_PACKETS; b++) {
      if (Date.now() - started > MAX_FRAME_WATCHDOG_MS) throw new Error('Per-frame watchdog exceeded');
      sendVerified(makePacket(f, b));
    }
    lastFrame = f; frames++; healthFrames++;
    if (unchanged) {
      keepalives++;
      if (keepalives === 1) log('First static keepalive frame verified.');
    }
    if (frames === 1) log('First complete nine-packet frame ACKed in ' + (Date.now() - started) + 'ms.');
    report(Date.now(), false);
  } catch (e) {
    report(Date.now(), true);
    stop('USB/sample/watchdog failure: ' + String(e));
  }
  device.pause(1);
}

export function Shutdown() { shutdown = true; phase = 'stopped'; lastFrame = null; }
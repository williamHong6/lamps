// --- Tunable parameters ---
const NUM_BLOCKS = 0;       // initial obstacles
const BLOCK_MIN  = 30;      // min edge for squares
const BLOCK_MAX  = 30;      // max edge for squares
const STEP_DEG   = 2;       // FOV step (deg)
const FOV_MIN    = 1;       // FOV min
const FOV_MAX    = 179;     // FOV max
const INIT_FOV   = 40;      // initial FOV (deg)
const MOVE_STEP_DEFAULT = 6;// arrow-key move step (px)
const SCREEN_LENGTH = 2400;
const SCREEN_WIDTH = 1800;

// Obstacle shapes
const SHAPE_SQUARE = 'square';
const SHAPE_CIRCLE = 'circle';
const CIRCLE_SEGMENTS = 28; // polygon segments to approximate circle

// Gradient alpha (near → far)
const NEAR_ALPHA = 200;
const FAR_ALPHA  = 20;

let lamps = [];
let blocks = []; // rect: {type:'square', x,y,w,h}; circle: {type:'circle', cx,cy,r}
let activeLamp = 0;
let currentShape = SHAPE_SQUARE; // shape created on click

// —— Simple UI —— //
let ui = {
  visible: false,
  panel: null,
  fovSlider: null,
  colorPicker: null,
  dirSlider: null,
  followMouse: null,
  applyAll: null,
  moveWithArrows: null,
  moveStepSlider: null,
  shapeSelector: null,
  blockSizeSlider: null, // NEW: size slider
  title: null
};

/* ----------------- Recording ----------------- */
const REC_FPS = 30;
let isRecording = false;
let mediaRecorder = null;
let recordChunks = [];
let p5CanvasRef = null;

function setup() {
  p5CanvasRef = createCanvas(SCREEN_LENGTH, SCREEN_WIDTH);
  frameRate(REC_FPS);
  noStroke();

  // recorder
  setupRecorder();

  // initial lamps (3)
  for (let i = 0; i < 3; i++) {
    let tries = 0;
    let pos;
    while (tries < 200) {
      let x = random(80, width - 80);
      let y = random(80, height - 80);
      if (!pointInAnyBlock(x, y)) {
        pos = createVector(x, y);
        break;
      }
      tries++;
    }
    let col = color(255, 230, 140, 255);
    lamps.push({ pos, col, dir: random(-PI, PI), fovDeg: INIT_FOV, followMouse: true });
  }

  // optional initial obstacles
  for (let i = 0; i < NUM_BLOCKS; i++) {
    const s = random(BLOCK_MIN, BLOCK_MAX);
    const x = random(30, width - s - 30);
    const y = random(30, height - s - 30);
    blocks.push({ type: SHAPE_SQUARE, x, y, w: s, h: s });
  }

  buildUI();
  syncUIFromLamp();
}

function draw() {
  background(1);

  // continuous arrow-key movement (if enabled)
  if (ui.moveWithArrows && ui.moveWithArrows.checked()) {
    let dx = 0, dy = 0;
    if (keyIsDown(LEFT_ARROW))  dx -= 1;
    if (keyIsDown(RIGHT_ARROW)) dx += 1;
    if (keyIsDown(UP_ARROW))    dy -= 1;
    if (keyIsDown(DOWN_ARROW))  dy += 1;
    if (dx !== 0 || dy !== 0) {
      const base = ui.moveStepSlider ? ui.moveStepSlider.value() : MOVE_STEP_DEFAULT;
      const factor = keyIsDown(SHIFT) ? 3 : 1;
      moveActiveLamp(dx * base * factor, dy * base * factor);
    }
  }

  // 1) obstacles
  fill(40);
  for (const b of blocks) {
    if (b.type === SHAPE_SQUARE) {
      rect(b.x, b.y, b.w, b.h);
    } else if (b.type === SHAPE_CIRCLE) {
      ellipse(b.cx, b.cy, b.r * 2, b.r * 2);
    }
  }

  const ctx = drawingContext;
ctx.save();
ctx.globalCompositeOperation = 'lighter'; // 用加色叠加
ctx.globalAlpha = 1.0;                     // 全亮，不衰减

for (let i = 0; i < lamps.length; i++) {
  const lamp = lamps[i];
  if (lamp.followMouse) {
    lamp.dir = atan2(mouseY - lamp.pos.y, mouseX - lamp.pos.x);
  }
  const poly = visibilityPolygonFOV(lamp.pos, getAllSegments(), lamp.dir, lamp.fovDeg);
  if (poly.length >= 2) {
    drawLightGradient(lamp, poly);
  }
}

ctx.restore();

  // 3) lamp heads
  for (let i = 0; i < lamps.length; i++) {
    drawLampHeadTriangle(lamps[i], i === activeLamp);
  }

  // 4) HUD
  fill(230);
  noStroke();
  textSize(12);
  text(
    `R=record; click = add ${currentShape}; C=clear; [ / ] = FOV; E=menu; S=screenshot; ←↑→↓ move (enable in menu)`,
    12, 18
  );
}

/* ----------------- Interaction ----------------- */
function mousePressed() {
  if (mouseX < 0 || mouseX > width || mouseY < 0 || mouseY > height) return;
  addBlockAt(mouseX, mouseY);
}

function keyPressed() {
  // R = start/stop recording
  if (keyCode === 82) { // 'R'
    toggleRecording();
    return false;
  }

  if (key === 'e' || key === 'E') {
    ui.visible = !ui.visible;
    ui.panel.style('display', ui.visible ? 'block' : 'none');
    if (ui.visible) syncUIFromLamp();
    return false;
  }

  if (key === 'c' || key === 'C') {
    blocks = [];
    return false;
  }

  if (key >= '1' && key <= '9') {
    const idx = int(key) - 1;
    if (idx >= 0 && idx < lamps.length) {
      activeLamp = idx;
      if (ui.visible) syncUIFromLamp();
    }
    return false;
  }

  if (key === '[') {
    applyFov(lamps[activeLamp].fovDeg - STEP_DEG);
    if (ui.visible) ui.fovSlider.value(lamps[activeLamp].fovDeg);
    return false;
  }
  
  if (key === ']') {
    applyFov(lamps[activeLamp].fovDeg + STEP_DEG);
    if (ui.visible) ui.fovSlider.value(lamps[activeLamp].fovDeg);
    return false;
  }

  if (key === 's' || key === 'S') {
    const fname = `lamps_${year()}-${month()}-${day()}_${hour()}-${minute()}-${second()}_${nf(frameCount, 6)}`;
    saveCanvas(fname, 'png');
    return false;
  }

  // single-step arrow move (if enabled)
  if (ui.moveWithArrows && ui.moveWithArrows.checked()) {
    let dx = 0, dy = 0;
    if (keyCode === LEFT_ARROW)  dx = -1;
    if (keyCode === RIGHT_ARROW) dx = +1;
    if (keyCode === UP_ARROW)    dy = -1;
    if (keyCode === DOWN_ARROW)  dy = +1;

    if (dx !== 0 || dy !== 0) {
      const base = ui.moveStepSlider ? ui.moveStepSlider.value() : MOVE_STEP_DEFAULT;
      const factor = keyIsDown(SHIFT) ? 3 : 1;
      moveActiveLamp(dx * base * factor, dy * base * factor);
      return false;
    }
  }
}

/* ----------------- Add obstacles (square/circle) ----------------- */
function addBlockAt(mx, my) {
  // NEW: prefer UI-selected size; fallback to random
  const useUI = ui.blockSizeSlider !== null && ui.blockSizeSlider !== undefined;
  const s = useUI ? ui.blockSizeSlider.value() : random(BLOCK_MIN, BLOCK_MAX);

  const margin = 30;

  if (currentShape === SHAPE_SQUARE) {
    let x = mx - s / 2;
    let y = my - s / 2;
    x = constrain(x, margin, width - s - margin);
    y = constrain(y, margin, height - s - margin);
    blocks.push({ type: SHAPE_SQUARE, x, y, w: s, h: s });
  } else if (currentShape === SHAPE_CIRCLE) {
    const r = s / 2;
    const cx = constrain(mx, margin + r, width - margin - r);
    const cy = constrain(my, margin + r, height - margin - r);
    blocks.push({ type: SHAPE_CIRCLE, cx, cy, r });
  }
}

/* ----------------- Movement helpers ----------------- */
function moveActiveLamp(dx, dy) {
  const l = lamps[activeLamp];
  if (!l) return;
  l.pos.x = constrain(l.pos.x + dx, 10, width - 10);
  l.pos.y = constrain(l.pos.y + dy, 10, height - 10);
}

/* ----------------- Light gradient ----------------- */
function drawLightGradient(lamp, poly) {
  let R = 0;
  for (const p of poly) {
    R = max(R, dist(lamp.pos.x, lamp.pos.y, p.x, p.y));
  }
  R = max(R, 1);

  const r = red(lamp.col);
  const g = green(lamp.col);
  const b = blue(lamp.col);

  const ctx = drawingContext;
  ctx.save();

  ctx.beginPath();
  ctx.moveTo(lamp.pos.x, lamp.pos.y);
  for (let i = 0; i < poly.length; i++) {
    ctx.lineTo(poly[i].x, poly[i].y);
  }
  ctx.closePath();
  ctx.clip();

  const grad = ctx.createRadialGradient(
    lamp.pos.x, lamp.pos.y, 0,
    lamp.pos.x, lamp.pos.y, R
  );
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${NEAR_ALPHA/255})`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${FAR_ALPHA/255})`);

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.restore();
}

/* ----------------- Lamp head (triangle) ----------------- */
function drawLampHeadTriangle(lamp, isActive) {
  const L = 18;
  const half = radians(lamp.fovDeg) / 2;
  const a1 = lamp.dir - half;
  const a2 = lamp.dir + half;

  const v1 = createVector(cos(a1), sin(a1)).mult(L);
  const v2 = createVector(cos(a2), sin(a2)).mult(L);

  push();
  noStroke();
  const base = isActive ? 240 : 120;
  fill(base);
  beginShape();
  vertex(lamp.pos.x, lamp.pos.y);
  vertex(lamp.pos.x + v1.x, lamp.pos.y + v1.y);
  vertex(lamp.pos.x + v2.x, lamp.pos.y + v2.y);
  endShape(CLOSE);
  pop();
}

/* ----------------- Geometry helpers ----------------- */
function pointInAnyBlock(px, py) {
  for (const b of blocks) {
    if (b.type === SHAPE_SQUARE) {
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return true;
    } else if (b.type === SHAPE_CIRCLE) {
      if (dist(px, py, b.cx, b.cy) <= b.r) return true;
    }
  }
  return false;
}

function getAllSegments() {
  const segs = [];
  // canvas border
  segs.push({ a: createVector(0, 0), b: createVector(width, 0) });
  segs.push({ a: createVector(width, 0), b: createVector(width, height) });
  segs.push({ a: createVector(width, height), b: createVector(0, height) });
  segs.push({ a: createVector(0, height), b: createVector(0, 0) });
  // obstacle borders
  for (const r of blocks) {
    if (r.type === SHAPE_SQUARE) {
      const x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
      segs.push({ a: createVector(x1, y1), b: createVector(x2, y1) });
      segs.push({ a: createVector(x2, y1), b: createVector(x2, y2) });
      segs.push({ a: createVector(x2, y2), b: createVector(x1, y2) });
      segs.push({ a: createVector(x1, y2), b: createVector(x1, y1) });
    } else if (r.type === SHAPE_CIRCLE) {
      const pts = [];
      for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
        const a = (TWO_PI * i) / CIRCLE_SEGMENTS;
        pts.push(createVector(r.cx + r.r * cos(a), r.cy + r.r * sin(a)));
      }
      for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
        const aPt = pts[i];
        const bPt = pts[(i + 1) % CIRCLE_SEGMENTS];
        segs.push({ a: aPt, b: bPt });
      }
    }
  }
  return segs;
}

// visibility polygon within FOV
function visibilityPolygonFOV(origin, segments, dirAngle, fovDeg) {
  const eps  = 1e-4;
  const half = radians(fovDeg) / 2;

  const rel = (a) => wrapAngle(a - dirAngle);
  const inRelSector = (ra) => (ra >= -half - 1e-9 && ra <= half + 1e-9);

  let relAngles = [];

  for (const s of segments) {
    for (const p of [s.a, s.b]) {
      const wa  = atan2(p.y - origin.y, p.x - origin.x);
      const rwa = rel(wa);
      if (inRelSector(rwa)) relAngles.push(rwa - eps, rwa, rwa + eps);
    }
  }

  relAngles.push(-half - eps, -half, -half + eps, +half - eps, +half, +half + eps);

  const step = radians(2);
  for (let a = -half; a <= half; a += step) relAngles.push(a);
  relAngles.push(-eps, +eps);

  relAngles = Array.from(new Set(relAngles.map(a => +a.toFixed(6))));

  let points = [];
  for (const ra of relAngles) {
    if (!inRelSector(ra)) continue;
    const absAng = wrapAngle(dirAngle + ra);
    const dx = cos(absAng), dy = sin(absAng);
    const ray = { a: origin.copy(), b: createVector(origin.x + dx * 10000, origin.y + dy * 10000) };

    let closestPt = null, closestDist = Infinity;
    for (const s of segments) {
      const ip = segmentIntersection(ray.a, ray.b, s.a, s.b);
      if (ip) {
        const d = p5.Vector.dist(origin, ip);
        if (d < closestDist) { closestDist = d; closestPt = ip; }
      }
    }
    if (closestPt) points.push({ x: closestPt.x, y: closestPt.y, r: ra });
  }

  points.sort((p1, p2) => p1.r - p2.r);

  const unique = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i === 0 || dist(p.x, p.y, points[i - 1].x, points[i - 1].y) > 0.5) {
      unique.push(createVector(p.x, p.y));
    }
  }
  return unique;
}

// segment intersection
function segmentIntersection(a, b, c, d) {
  const r = p5.Vector.sub(b, a);
  const s = p5.Vector.sub(d, c);
  const rxs = cross2D(r, s);
  const q_p = p5.Vector.sub(c, a);
  const qpxr = cross2D(q_p, r);

  if (abs(rxs) < 1e-8 && abs(qpxr) < 1e-8) {
    const t0 = dot2D(q_p, r) / dot2D(r, r);
    const t1 = t0 + dot2D(s, r) / dot2D(r, r);
    const tmin = min(t0, t1), tmax = max(t0, t1);
    if (tmax < 0 || tmin > 1) return null;
    const t = constrain(tmin, 0, 1);
    return createVector(a.x + t * r.x, a.y + t * r.y);
  }
  if (abs(rxs) < 1e-8 && abs(qpxr) >= 1e-8) return null;

  const t = cross2D(q_p, s) / rxs;
  const u = cross2D(q_p, r) / rxs;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return createVector(a.x + t * r.x, a.y + t * r.y);
  }
  return null;
}

function cross2D(v, w) { return v.x * w.y - v.y * w.x; }
function dot2D(v, w)   { return v.x * w.x + v.y * w.y; }

function wrapAngle(a) {
  let x = a;
  while (x <= -PI) x += TWO_PI;
  while (x >  PI) x -= TWO_PI;
  return x;
}

/* ----------------- UI (English) ----------------- */
function buildUI() {
  ui.panel = createDiv();
  ui.panel.style('position', 'fixed');
  ui.panel.style('top', '16px');
  ui.panel.style('right', '16px');
  ui.panel.style('padding', '12px 14px');
  ui.panel.style('background', 'rgba(255,255,255,0.92)');
  ui.panel.style('border', '1px solid #ccc');
  ui.panel.style('border-radius', '8px');
  ui.panel.style('font-family', 'system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial');
  ui.panel.style('font-size', '13px');
  ui.panel.style('line-height', '1.4');
  ui.panel.style('box-shadow', '0 2px 10px rgba(0,0,0,0.12)');
  ui.panel.style('z-index', '9999');

  ui.title = createDiv('Lighting Settings (press E to toggle)');
  ui.title.parent(ui.panel);
  ui.title.style('font-weight', '700');
  ui.title.style('margin-bottom', '8px');

  const sel = createDiv(`Active lamp: <b>${activeLamp+1}</b> (press 1/2/3… to switch)`);
  sel.parent(ui.panel);
  sel.id('selLampRow');
  sel.style('margin-bottom', '8px');

  // FOV slider
  const fovRow = createDiv('Field of View (°)');
  fovRow.parent(ui.panel);
  ui.fovSlider = createSlider(FOV_MIN, FOV_MAX, INIT_FOV, 1);
  ui.fovSlider.parent(ui.panel);
  ui.fovSlider.style('width', '240px');
  const fovVal = createDiv('');
  fovVal.parent(ui.panel);
  fovVal.style('margin-bottom', '10px');

  ui.fovSlider.input(() => {
    const val = ui.fovSlider.value();
    fovVal.html(`Current: <b>${val}</b>°`);
    applyFov(val);
  });

  // Direction angle
  const dirRow = createDiv('Direction (°; 0 = right, increasing CCW)');
  dirRow.parent(ui.panel);
  ui.dirSlider = createSlider(0, 360, 0, 1);
  ui.dirSlider.parent(ui.panel);
  ui.dirSlider.style('width', '240px');
  const dirVal = createDiv('');
  dirVal.parent(ui.panel);
  dirVal.style('margin-bottom', '10px');

  ui.dirSlider.input(() => {
    const deg = ui.dirSlider.value();
    dirVal.html(`Current: <b>${deg}</b>°`);
    applyDirectionDeg(deg);
  });

  // Follow mouse
  ui.followMouse = createCheckbox('Follow mouse direction', true);
  ui.followMouse.parent(ui.panel);
  ui.followMouse.changed(() => {
    applyFollowMouse(ui.followMouse.checked());
  });

  // Color picker
  const clrRow = createDiv('Light color');
  clrRow.parent(ui.panel);
  ui.colorPicker = createColorPicker('#ffe68c');
  ui.colorPicker.parent(ui.panel);
  ui.colorPicker.style('width', '240px');
  const clrNote = createDiv();
  clrNote.parent(ui.panel);

  ui.colorPicker.input(() => {
    const c = color(ui.colorPicker.value());
    applyColor(c);
  });

  // Apply to all
  const applyRow = createDiv();
  applyRow.parent(ui.panel);
  applyRow.style('margin-top', '10px');
  ui.applyAll = createCheckbox('Apply to all lamps', false);
  ui.applyAll.parent(applyRow);

  // Arrow movement
  const moveRow = createDiv();
  moveRow.parent(ui.panel);
  moveRow.style('margin-top', '10px');

  ui.moveWithArrows = createCheckbox('Move active lamp with arrow keys (Shift to boost)', false);
  ui.moveWithArrows.parent(moveRow);

  const stepLabel = createDiv('Move step (px)');
  stepLabel.parent(ui.panel);

  ui.moveStepSlider = createSlider(1, 40, MOVE_STEP_DEFAULT, 1);
  ui.moveStepSlider.parent(ui.panel);
  ui.moveStepSlider.style('width', '240px');

  // Shape selector
  const shapeLabel = createDiv('Obstacle shape on click');
  shapeLabel.parent(ui.panel);
  ui.shapeSelector = createSelect();
  ui.shapeSelector.parent(ui.panel);
  ui.shapeSelector.style('width', '240px');
  ui.shapeSelector.option('Square', SHAPE_SQUARE);
  ui.shapeSelector.option('Circle', SHAPE_CIRCLE);
  ui.shapeSelector.selected(currentShape);
  ui.shapeSelector.changed(() => {
    currentShape = ui.shapeSelector.value();
  });

  // NEW: Size slider for created obstacles
  const sizeLabel = createDiv('Obstacle size (px)');
  sizeLabel.parent(ui.panel);
  // range 10–200, default 30 (you can change default as you like)
  ui.blockSizeSlider = createSlider(10, 200, 30, 1);
  ui.blockSizeSlider.parent(ui.panel);
  ui.blockSizeSlider.style('width', '240px');

  // hidden by default (toggle with E)
  ui.panel.style('display', 'none');
}

function syncUIFromLamp() {
  const L = lamps[activeLamp];
  if (!L) return;
  ui.fovSlider.value(L.fovDeg);
  const hex = rgbToHex(red(L.col), green(L.col), blue(L.col));
  ui.colorPicker.value(hex);
  const deg = floor(degrees(L.dir));
  ui.dirSlider.value((deg % 360 + 360) % 360);
  ui.followMouse.checked(L.followMouse);
  const row = select('#selLampRow');
  if (row) row.html(`Active lamp: <b>${activeLamp+1}</b> (press 1/2/3… to switch)`);
}

/* ----------------- Apply helpers ----------------- */
function applyFov(val) {
  const v = constrain(val, FOV_MIN, FOV_MAX);
  if (ui.applyAll.checked()) {
    for (const l of lamps) l.fovDeg = v;
  } else {
    lamps[activeLamp].fovDeg = v;
  }
}

function applyColor(c) {
  c.setAlpha(255);
  if (ui.applyAll.checked()) {
    for (const l of lamps) l.col = color(c);
  } else {
    lamps[activeLamp].col = color(c);
  }
}

function applyDirectionDeg(deg) {
  const rad = radians(((deg % 360) + 360) % 360);
  if (ui.applyAll.checked()) {
    for (const l of lamps) {
      l.dir = rad;
      l.followMouse = false;
    }
  } else {
    lamps[activeLamp].dir = rad;
    lamps[activeLamp].followMouse = false;
  }
}

function applyFollowMouse(flag) {
  if (ui.applyAll.checked()) {
    for (const l of lamps) l.followMouse = flag;
  } else {
    lamps[activeLamp].followMouse = flag;
  }
}

/* ----------------- Utils ----------------- */
function rgbToHex(r, g, b) {
  const toHex = (v) => {
    const s = int(v).toString(16);
    return s.length === 1 ? '0' + s : s;
  };
  return '#' + toHex(r) + toHex(g) + toHex(b);
}

/* ----------------- Recording impl ----------------- */
function setupRecorder() {
  try {
    const stream = p5CanvasRef.elt.captureStream(REC_FPS);
    mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9' });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordChunks.push(e.data);
    };
    mediaRecorder.onstop = exportRecordedVideo;
  } catch (err) {
    console.error('MediaRecorder init failed:', err);
  }
}

function toggleRecording() {
  if (!mediaRecorder) {
    console.warn('MediaRecorder not available');
    return;
  }
  if (!isRecording) {
    recordChunks.length = 0;
    mediaRecorder.start();
    isRecording = true;
    console.log('recording started!');
  } else {
    mediaRecorder.stop();
    isRecording = false;
    console.log('recording stopped!');
  }
}

function exportRecordedVideo() {
  const blob = new Blob(recordChunks, { type: 'video/webm' });

  const v = document.createElement('video');
  v.controls = true;
  v.src = URL.createObjectURL(blob);
  v.style.display = 'block';
  v.style.maxWidth = '100%';
  v.style.margin = '12px 0';
  document.body.appendChild(v);

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = `lamps_${timestamp()}.webm`;
  document.body.appendChild(a);
  a.click();
  URL.revokeObjectURL(url);
}

function timestamp() {
  const pad = (n) => String(n).padStart(2, '0');
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

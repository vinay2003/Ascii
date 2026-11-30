const ASCII_RAMP =
  "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^'.";

const DEFAULT_TILT_RAD = (28 * Math.PI) / 180;
const BLINK_DURATION_MS = 170;
const ASSEMBLY_DURATION_MS = 3000;

const PHOTOS = [
  { src: 'portrait.jpg', label: 'Photo 1/2', mode: 'solo', hasOpenEyes: true },
  { src: 'portrait2.jpg', label: 'Photo 2/2', mode: 'couple', hasOpenEyes: false },
];

const canvas = document.getElementById('ascii-canvas');
const ctx = canvas.getContext('2d', { alpha: false });

const controlPill = document.getElementById('control-pill');
const btnSwitch = document.getElementById('btn-switch');
const switchLabel = document.getElementById('switch-label');
const btnReplay = document.getElementById('btn-replay');
const btnBlink = document.getElementById('btn-blink');
const btnFullscreen = document.getElementById('btn-fullscreen');
const fsLabel = document.getElementById('fs-label');
const btnHide = document.getElementById('btn-hide');
const sliderCutoff = document.getElementById('slider-cutoff');
const sliderWind = document.getElementById('slider-wind');
const valCutoff = document.getElementById('val-cutoff');
const valWind = document.getElementById('val-wind');
const uiToast = document.getElementById('ui-toast');

const state = {
  width: 0,
  height: 0,
  dpr: 1,
  cellSize: 6,
  fontSize: 6.8,
  cols: 0,
  rows: 0,
  offsetX: 0,
  offsetY: 0,
  drawW: 0,
  drawH: 0,
  cells: [],
  photoIndex: 0,
  loadedImages: [null, null],
  img: null,
  bgCutoff: parseFloat(sliderCutoff.value),
  windStrength: parseFloat(sliderWind.value),
  assemblyStart: performance.now(),
  blinkStart: -1,
  nextBlinkAt: performance.now() + 3600,
  doubleBlinkPending: false,
  mouseX: -9999,
  mouseY: -9999,
  mouseActive: false,
  pointerDownAt: 0,
  pointerDownX: 0,
  pointerDownY: 0,
  lastTapAt: 0,
  uiHidden: false,
  idleTimer: null,
  toastTimer: null,
  eyes: createFallbackEyes(),
};

function createFallbackEyes() {
  return {
    rightEye: {
      cx: 0.785,
      cy: 0.292,
      rx: 0.064,
      ry: 0.036,
      angle: DEFAULT_TILT_RAD,
      lidColor: [206, 165, 148],
    },
    leftEye: {
      cx: 0.942,
      cy: 0.402,
      rx: 0.056,
      ry: 0.034,
      angle: DEFAULT_TILT_RAD,
      lidColor: [200, 158, 142],
    },
  };
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Photo 1 (solo portrait.jpg) background mask:
 * Removes top-left doorway/ceiling and bottom-right indoor window gap.
 */
function computeSoloBackgroundAlpha(nx, ny, r, g, b, luma, cutoff) {
  const hairTopCurve = 0.395 - 0.56 * nx + 0.21 * nx * nx;
  const topFeather = 0.035 + cutoff * 0.035;

  if (ny < hairTopCurve - 0.015) return 0;

  let alpha = 1.0;

  if (ny < hairTopCurve + topFeather) {
    const t = smoothstep(hairTopCurve - 0.015, hairTopCurve + topFeather, ny);
    const warmth = Math.max(0, r - b);
    const isBrightNeutral = luma > 0.54 && warmth < 24;
    alpha *= isBrightNeutral ? t * 0.22 : t;
  }

  if (nx < 0.48 && ny < 0.36) {
    const diag = 0.37 - 0.52 * nx;
    if (ny < diag) {
      alpha *= smoothstep(diag - 0.03, diag + 0.02, ny);
    }
  }

  if (nx < 0.06 && ny < 0.44 && luma > 0.62) {
    alpha *= smoothstep(0.0, 0.06, nx);
  }

  if (nx > 0.78 && ny > 0.50 && ny < 0.72) {
    const dx = (nx - 0.93) / 0.14;
    const dy = (ny - 0.61) / 0.105;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1.15) {
      const isCrimson = r - g > 22 && r > 70;
      const isDarkHair = luma < 0.19;
      if (!isCrimson && !isDarkHair) {
        alpha *= smoothstep(0.65 - cutoff * 0.2, 1.12, dist);
      }
    }
  }

  if (cutoff > 0.35 && luma > 0.78 && nx < 0.22 && ny < 0.48) {
    alpha *= clamp(1 - (cutoff - 0.35) * 1.2, 0, 1);
  }

  if (alpha < 0.06 + cutoff * 0.08) return 0;
  return clamp(alpha, 0, 1);
}

/**
 * Photo 2 (couple portrait2.jpg) background mask:
 * Removes cream/beige upper wall and top-left dark headboard into pure #000000.
 */
function computeCoupleBackgroundAlpha(nx, ny, r, g, b, luma, cutoff) {
  // Upper silhouette curve over his hair crown (peak ~0.36, 0.02) and her hair (right)
  let topCurve;
  if (nx < 0.36) {
    const t = nx / 0.36;
    topCurve = 0.20 - 0.18 * Math.sin(t * Math.PI * 0.5);
  } else if (nx < 0.65) {
    const t = (nx - 0.36) / 0.29;
    topCurve = 0.02 + 0.13 * (t * t);
  } else {
    const t = (nx - 0.65) / 0.35;
    topCurve = 0.15 + 0.09 * t;
  }

  const feather = 0.03 + cutoff * 0.035;
  if (ny < topCurve - 0.015) return 0;

  let alpha = 1.0;

  if (ny < topCurve + feather) {
    alpha *= smoothstep(topCurve - 0.015, topCurve + feather, ny);
  }

  // Bright cream/beige wall in upper half (nx: 0..1, ny: 0..0.42)
  if (ny < 0.42) {
    const isCreamWall = luma > 0.66 && Math.abs(r - g) < 28 && r - b < 55 && r > 155;
    if (isCreamWall) {
      // Protect her bright forehead/cheek around center-right (nx: 0.56..0.72, ny: 0.24..0.42)
      const inFace = nx > 0.54 && nx < 0.74 && ny > 0.22;
      if (!inFace) {
        alpha *= clamp(1 - (0.35 + cutoff * 0.85), 0, 1);
      }
    }
  }

  // Top-left dark grey headboard behind his hood (nx < 0.24, ny < 0.26)
  if (nx < 0.24 && ny < 0.26 && cutoff > 0.2) {
    const isNeutralGrey = Math.abs(r - g) < 12 && Math.abs(g - b) < 14 && luma < 0.30;
    if (isNeutralGrey) {
      alpha *= clamp(1 - (cutoff - 0.2) * 1.3, 0, 1);
    }
  }

  if (alpha < 0.06 + cutoff * 0.08) return 0;
  return clamp(alpha, 0, 1);
}

function computeSoloHairWeight(nx, ny, r, g, rawLuma) {
  if (nx > 0.58 && ny < 0.56) return 0;
  const faceNeckEdge = 0.43 + 0.24 * smoothstep(0.18, 0.58, ny);
  if (nx > faceNeckEdge) return 0;
  const isCrimson = r - g > 26 && r > 80;
  if (isCrimson && ny > 0.48) return 0;
  if (ny > 0.76) return 0;

  const horizontalFade = smoothstep(faceNeckEdge, faceNeckEdge - 0.18, nx);
  const verticalFade = smoothstep(0.10, 0.24, ny) * smoothstep(0.78, 0.58, ny);
  const tipFactor =
    clamp((0.52 - nx) * 1.5, 0.15, 1.0) * clamp((ny - 0.15) * 1.35, 0.2, 1.0);

  return clamp(horizontalFade * verticalFade * (0.45 + 0.55 * tipFactor), 0, 1);
}

function computeCoupleHairWeight(nx, ny, luma) {
  // Her flowing dark hair on the right side (nx > 0.72, ny: 0.18..0.64), protecting faces
  if (nx < 0.72 || ny < 0.17 || ny > 0.66) return 0;
  if (luma > 0.62 && nx < 0.80) return 0; // protect cheek/ear highlight
  const hFade = smoothstep(0.72, 0.86, nx);
  const vFade = smoothstep(0.17, 0.26, ny) * smoothstep(0.66, 0.52, ny);
  return clamp(hFade * vFade * 0.85, 0, 1);
}

function computeBreathWeight(ny, mode) {
  const startY = mode === 'couple' ? 0.46 : 0.52;
  if (ny < startY) return 0;
  return smoothstep(startY, startY + 0.16, ny);
}

function getEyeMaskInfo(nx, ny, eye) {
  const dx = nx - eye.cx;
  const dy = ny - eye.cy;
  const cos = Math.cos(eye.angle);
  const sin = Math.sin(eye.angle);
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const normDist = Math.sqrt((lx / eye.rx) ** 2 + (ly / eye.ry) ** 2);
  return { normDist, lx, ly };
}

function sampleEyelidColor(data, cols, rows, eye) {
  const sin = Math.sin(eye.angle);
  const cos = Math.cos(eye.angle);
  const sampleNx = clamp(eye.cx + sin * (eye.ry * 1.35), 0, 0.99);
  const sampleNy = clamp(eye.cy - cos * (eye.ry * 1.35), 0, 0.99);
  const gx = clamp(Math.round(sampleNx * (cols - 1)), 0, cols - 1);
  const gy = clamp(Math.round(sampleNy * (rows - 1)), 0, rows - 1);
  const idx = (gy * cols + gx) * 4;
  return [data[idx], data[idx + 1], data[idx + 2]];
}

async function tryDetectFaceLandmarks(img) {
  if (PHOTOS[state.photoIndex].mode !== 'solo') return;
  try {
    const vision = await import(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm'
    );
    const { FaceLandmarker, FilesetResolver } = vision;
    const filesetResolver = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
    );
    const landmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        delegate: 'GPU',
      },
      runningMode: 'IMAGE',
      numFaces: 1,
      minFaceDetectionConfidence: 0.25,
      minFacePresenceConfidence: 0.25,
    });

    const result = landmarker.detect(img);
    if (!result.faceLandmarks || result.faceLandmarks.length === 0) {
      landmarker.close();
      return;
    }

    const lm = result.faceLandmarks[0];
    const buildEyeFromLandmarks = (outerIdx, innerIdx, topIdx, botIdx, fallback) => {
      const outer = lm[outerIdx];
      const inner = lm[innerIdx];
      const top = lm[topIdx];
      const bot = lm[botIdx];
      if (!outer || !inner || !top || !bot) return fallback;

      const cx = (outer.x + inner.x) * 0.5;
      const cy = (top.y + bot.y) * 0.5;
      const dx = inner.x - outer.x;
      const dy = inner.y - outer.y;
      const angle = Math.atan2(dy, dx);
      const rx = Math.max(0.04, Math.hypot(dx, dy) * 0.58);
      const ry = Math.max(0.025, Math.hypot(bot.x - top.x, bot.y - top.y) * 0.95);

      return { ...fallback, cx, cy, rx, ry, angle };
    };

    state.eyes = {
      rightEye: buildEyeFromLandmarks(33, 133, 159, 145, state.eyes.rightEye),
      leftEye: buildEyeFromLandmarks(362, 263, 386, 374, state.eyes.leftEye),
    };

    landmarker.close();
    if (state.img && PHOTOS[state.photoIndex].mode === 'solo') {
      buildGrid(false);
    }
  } catch {
    // Offline or blocked CDN: calibrated fallback coordinates remain active
  }
}

function buildGrid(resetAssembly = true) {
  if (!state.img) return;

  const photo = PHOTOS[state.photoIndex];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isMobile = vw < 720;
  const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.75 : 2);

  canvas.width = Math.floor(vw * dpr);
  canvas.height = Math.floor(vh * dpr);
  canvas.style.width = `${vw}px`;
  canvas.style.height = `${vh}px`;

  state.width = vw;
  state.height = vh;
  state.dpr = dpr;

  const imgAspect = state.img.naturalWidth / state.img.naturalHeight;
  let drawW, drawH;

  if (vh >= vw) {
    // Portrait / mobile: true full-screen edge-to-edge cover
    drawH = vh;
    drawW = drawH * imgAspect;
    if (drawW < vw) {
      drawW = vw;
      drawH = drawW / imgAspect;
    }
  } else {
    // Landscape / desktop: full 100% height, centered on pure #000000
    drawH = vh;
    drawW = drawH * imgAspect;
    if (drawW > vw) {
      drawW = vw;
      drawH = drawW / imgAspect;
    }
  }

  const cellSize = isMobile
    ? clamp(Math.round((Math.min(vw, drawW) / 86) * 2) / 2, 4, 5.5)
    : 6;

  state.cellSize = cellSize;
  state.fontSize = +(cellSize * 1.13).toFixed(2);

  const cols = Math.max(24, Math.floor(drawW / cellSize));
  const rows = Math.max(24, Math.floor(drawH / cellSize));

  state.cols = cols;
  state.rows = rows;
  state.drawW = cols * cellSize;
  state.drawH = rows * cellSize;
  state.offsetX = Math.floor((vw - state.drawW) * 0.5);
  state.offsetY = Math.floor((vh - state.drawH) * 0.5);

  const offscreen = document.createElement('canvas');
  offscreen.width = cols;
  offscreen.height = rows;
  const octx = offscreen.getContext('2d', { willReadFrequently: true });
  octx.drawImage(state.img, 0, 0, cols, rows);

  const imgData = octx.getImageData(0, 0, cols, rows);
  const raw = imgData.data;

  if (photo.hasOpenEyes) {
    state.eyes.rightEye.lidColor = sampleEyelidColor(raw, cols, rows, state.eyes.rightEye);
    state.eyes.leftEye.lidColor = sampleEyelidColor(raw, cols, rows, state.eyes.leftEye);
  }

  const lumaBuf = new Float32Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    const p = i * 4;
    lumaBuf[i] = (0.2126 * raw[p] + 0.7152 * raw[p + 1] + 0.0722 * raw[p + 2]) / 255;
  }

  const cells = [];
  const rampLen = ASCII_RAMP.length;

  for (let y = 0; y < rows; y++) {
    const ny = y / (rows - 1);
    for (let x = 0; x < cols; x++) {
      const nx = x / (cols - 1);
      const i = y * cols + x;
      const p = i * 4;

      const rawLuma = lumaBuf[i];
      const bgAlpha =
        photo.mode === 'solo'
          ? computeSoloBackgroundAlpha(nx, ny, raw[p], raw[p + 1], raw[p + 2], rawLuma, state.bgCutoff)
          : computeCoupleBackgroundAlpha(nx, ny, raw[p], raw[p + 1], raw[p + 2], rawLuma, state.bgCutoff);

      if (bgAlpha <= 0) continue;

      const tx = state.offsetX + x * cellSize + cellSize * 0.5;
      const ty = state.offsetY + y * cellSize + cellSize * 0.5;

      // Skip offscreen cells in cover mode on narrow screens
      if (tx < -cellSize || tx > vw + cellSize || ty < -cellSize || ty > vh + cellSize) {
        continue;
      }

      let eyeRef = null;
      let eyeInfo = null;
      if (photo.hasOpenEyes) {
        const rEye = getEyeMaskInfo(nx, ny, state.eyes.rightEye);
        const lEye = getEyeMaskInfo(nx, ny, state.eyes.leftEye);
        if (rEye.normDist <= 1.05) {
          eyeRef = state.eyes.rightEye;
          eyeInfo = rEye;
        } else if (lEye.normDist <= 1.05) {
          eyeRef = state.eyes.leftEye;
          eyeInfo = lEye;
        }
      }

      let localSum = 0;
      let count = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const sy = y + ky;
        if (sy < 0 || sy >= rows) continue;
        for (let kx = -1; kx <= 1; kx++) {
          const sx = x + kx;
          if (sx < 0 || sx >= cols) continue;
          localSum += lumaBuf[sy * cols + sx];
          count++;
        }
      }
      const localMean = localSum / count;
      const microStrength = eyeRef ? 0.62 : 0.45;
      const microBoost = (rawLuma - localMean) * microStrength;

      const contrastFactor = eyeRef ? 1.24 : 1.18;
      let r = clamp((raw[p] - 128) * contrastFactor + 128 + microBoost * 255, 0, 255);
      let g = clamp((raw[p + 1] - 128) * contrastFactor + 128 + microBoost * 255, 0, 255);
      let b = clamp((raw[p + 2] - 128) * contrastFactor + 128 + microBoost * 255, 0, 255);

      const enhLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const satFactor = 1.25;
      r = clamp(Math.round(enhLuma + (r - enhLuma) * satFactor), 0, 255);
      g = clamp(Math.round(enhLuma + (g - enhLuma) * satFactor), 0, 255);
      b = clamp(Math.round(enhLuma + (b - enhLuma) * satFactor), 0, 255);

      const luma = clamp(Math.pow(enhLuma / 255, 0.92), 0, 1);
      const charIdx = clamp(Math.floor((1 - luma) * (rampLen - 1)), 0, rampLen - 1);
      const ch = ASCII_RAMP[charIdx];

      const hairWeight = eyeRef
        ? 0
        : photo.mode === 'solo'
          ? computeSoloHairWeight(nx, ny, r, g, rawLuma)
          : computeCoupleHairWeight(nx, ny, rawLuma);
      const breathWeight = eyeRef ? 0 : computeBreathWeight(ny, photo.mode);
      const shimmerEligible =
        (hairWeight > 0.25 && luma > 0.56) || (eyeRef !== null && luma > 0.55);

      const angle = Math.random() * Math.PI * 2;
      const dist = 100 + Math.random() * Math.max(vw, vh) * 0.6;
      const sx = clamp(tx + Math.cos(angle) * dist, 8, vw - 8);
      const sy = clamp(ty + Math.sin(angle) * dist, 8, vh - 8);

      const focusX = photo.mode === 'solo' ? 0.76 : 0.52;
      const focusY = photo.mode === 'solo' ? 0.36 : 0.34;
      const faceDist = Math.hypot(nx - focusX, ny - focusY);
      const delay = clamp(faceDist * 0.65 + Math.random() * 0.25, 0, 0.95);

      const colorStr =
        bgAlpha < 0.99
          ? `rgba(${r},${g},${b},${bgAlpha.toFixed(2)})`
          : `rgb(${r},${g},${b})`;

      cells.push({
        nx,
        ny,
        tx,
        ty,
        sx,
        sy,
        ox: 0,
        oy: 0,
        vx: 0,
        vy: 0,
        r,
        g,
        b,
        colorStr,
        alpha: bgAlpha,
        ch,
        charIdx,
        hairWeight,
        breathWeight,
        shimmerEligible,
        shimmerPhase: Math.random() * Math.PI * 2,
        eyeRef,
        eyeInfo,
        startAlpha: 0.08 + Math.random() * 0.35,
        delay,
      });
    }
  }

  state.cells = cells;
  if (resetAssembly) {
    state.assemblyStart = performance.now();
  }
}

function triggerReplay() {
  for (let i = 0; i < state.cells.length; i++) {
    const c = state.cells[i];
    const angle = Math.random() * Math.PI * 2;
    const dist = 100 + Math.random() * Math.max(state.width, state.height) * 0.6;
    c.sx = clamp(c.tx + Math.cos(angle) * dist, 8, state.width - 8);
    c.sy = clamp(c.ty + Math.sin(angle) * dist, 8, state.height - 8);
    c.ox = 0;
    c.oy = 0;
    c.vx = 0;
    c.vy = 0;
  }
  state.assemblyStart = performance.now();
}

function triggerBlink(now = performance.now()) {
  if (!PHOTOS[state.photoIndex].hasOpenEyes) return;
  if (state.blinkStart < 0) {
    state.blinkStart = now;
  }
}

function getBlinkAmount(now) {
  if (!PHOTOS[state.photoIndex].hasOpenEyes) return 0;
  if (state.blinkStart < 0) {
    if (now >= state.nextBlinkAt) {
      state.blinkStart = now;
      state.doubleBlinkPending = Math.random() < 0.24;
    }
    return 0;
  }

  const elapsed = now - state.blinkStart;
  if (elapsed >= BLINK_DURATION_MS) {
    state.blinkStart = -1;
    if (state.doubleBlinkPending) {
      state.doubleBlinkPending = false;
      state.nextBlinkAt = now + 150;
    } else {
      state.nextBlinkAt = now + 3500 + Math.random() * 1500;
    }
    return 0;
  }

  return Math.sin((elapsed / BLINK_DURATION_MS) * Math.PI);
}

function render(now) {
  requestAnimationFrame(render);

  const dpr = state.dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, state.width, state.height);

  const cells = state.cells;
  const len = cells.length;
  if (len === 0) return;

  ctx.font = `500 ${state.fontSize}px 'JetBrains Mono', monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const tSec = now * 0.001;
  const assemblyElapsed = (now - state.assemblyStart) / ASSEMBLY_DURATION_MS;
  const isAssembling = assemblyElapsed < 1.05;
  const blinkAmount = getBlinkAmount(now);
  const wind = state.windStrength;
  const mx = state.mouseX;
  const my = state.mouseY;
  const mouseActive = state.mouseActive;
  const mouseRadius = state.width < 720 ? 74 : 92;
  const mouseRadiusSq = mouseRadius * mouseRadius;
  const breathY = Math.sin(tSec * 1.65) * 1.5;

  for (let i = 0; i < len; i++) {
    const c = cells[i];

    let px = c.tx;
    let py = c.ty;
    let dynamicAlpha = -1;

    if (isAssembling) {
      const localT = clamp((assemblyElapsed - c.delay * 0.38) / (1 - c.delay * 0.38), 0, 1);
      const inv = 1 - localT;
      const ease = 1 - inv * inv * inv * Math.cos(localT * Math.PI * 1.15);
      const settle = clamp(ease, 0, 1.02);
      px = c.sx + (c.tx - c.sx) * settle;
      py = c.sy + (c.ty - c.sy) * settle;
      dynamicAlpha = c.alpha * (c.startAlpha + (1 - c.startAlpha) * smoothstep(0, 0.75, localT));
    }

    if (c.hairWeight > 0 && wind > 0) {
      const diagPhase = c.nx * 7.5 + c.ny * 6.0 - tSec * 2.1;
      const sway = Math.sin(diagPhase) * 3.8 * c.hairWeight * wind;
      const swaySecondary = Math.cos(diagPhase * 1.7 + c.ny * 4.0) * 1.2 * c.hairWeight * wind;
      px += sway * 0.82 + swaySecondary * 0.5;
      py += sway * 0.45 - swaySecondary * 0.3;
    }

    if (c.breathWeight > 0) {
      py += breathY * c.breathWeight;
    }

    if (mouseActive) {
      const dx = px + c.ox - mx;
      const dy = py + c.oy - my;
      const distSq = dx * dx + dy * dy;
      if (distSq < mouseRadiusSq && distSq > 0.01) {
        const dist = Math.sqrt(distSq);
        const force = (1 - dist / mouseRadius) * 2.5;
        c.vx += (dx / dist) * force;
        c.vy += (dy / dist) * force;
      }
    }

    if (c.ox !== 0 || c.oy !== 0 || c.vx !== 0 || c.vy !== 0) {
      c.vx = (c.vx - c.ox * 0.14) * 0.78;
      c.vy = (c.vy - c.oy * 0.14) * 0.78;
      c.ox += c.vx;
      c.oy += c.vy;
      if (Math.abs(c.ox) < 0.02 && Math.abs(c.oy) < 0.02 && Math.abs(c.vx) < 0.02 && Math.abs(c.vy) < 0.02) {
        c.ox = 0;
        c.oy = 0;
        c.vx = 0;
        c.vy = 0;
      }
      px += c.ox;
      py += c.oy;
    }

    let ch = c.ch;
    let fill = c.colorStr;

    if (c.eyeRef && blinkAmount > 0.01) {
      const eye = c.eyeRef;
      const { normDist, ly } = c.eyeInfo;
      const relY = ly / eye.ry;
      const lidThreshold = -1 + blinkAmount * 2.05;

      if (relY < lidThreshold && normDist <= 1.02) {
        const blend = smoothstep(1.02, 0.75, normDist) * blinkAmount;
        const [lr, lg, lb] = eye.lidColor;

        const shiftPx = blinkAmount * eye.ry * state.drawH * 0.55;
        px += -Math.sin(eye.angle) * shiftPx;
        py += Math.cos(eye.angle) * shiftPx;

        let r = Math.round(c.r + (lr - c.r) * blend);
        let g = Math.round(c.g + (lg - c.g) * blend);
        let b = Math.round(c.b + (lb - c.b) * blend);

        const distToEdge = Math.abs(relY - lidThreshold);
        if (distToEdge < 0.35 && blinkAmount > 0.6) {
          r = Math.round(r * 0.45);
          g = Math.round(g * 0.45);
          b = Math.round(b * 0.45);
          ch = '-';
        }
        fill = dynamicAlpha >= 0
          ? `rgba(${r},${g},${b},${dynamicAlpha.toFixed(2)})`
          : `rgb(${r},${g},${b})`;
      } else if (dynamicAlpha >= 0) {
        fill = `rgba(${c.r},${c.g},${c.b},${dynamicAlpha.toFixed(2)})`;
      }
    } else if (c.shimmerEligible) {
      const twinkle = Math.sin(tSec * 3.8 + c.shimmerPhase);
      if (twinkle > 0.78) {
        const boost = (twinkle - 0.78) * 1.1;
        const r = clamp(Math.round(c.r + boost * 35), 0, 255);
        const g = clamp(Math.round(c.g + boost * 35), 0, 255);
        const b = clamp(Math.round(c.b + boost * 35), 0, 255);
        if (twinkle > 0.92 && c.charIdx > 1) {
          ch = ASCII_RAMP[c.charIdx - 1];
        }
        fill = dynamicAlpha >= 0
          ? `rgba(${r},${g},${b},${dynamicAlpha.toFixed(2)})`
          : `rgb(${r},${g},${b})`;
      } else if (dynamicAlpha >= 0) {
        fill = `rgba(${c.r},${c.g},${c.b},${dynamicAlpha.toFixed(2)})`;
      }
    } else if (dynamicAlpha >= 0) {
      fill = `rgba(${c.r},${c.g},${c.b},${dynamicAlpha.toFixed(2)})`;
    }

    ctx.fillStyle = fill;
    ctx.fillText(ch, px, py);
  }
}

// --- Photo Switching & Fullscreen ---

function loadPhoto(index, runAssembly = true) {
  state.photoIndex = index;
  const photo = PHOTOS[index];
  switchLabel.textContent = photo.label;
  btnBlink.style.display = photo.hasOpenEyes ? '' : 'none';
  state.blinkStart = -1;

  const applyLoaded = (loadedImg) => {
    state.img = loadedImg;
    buildGrid(runAssembly);
    if (photo.mode === 'solo') {
      tryDetectFaceLandmarks(loadedImg);
    }
  };

  if (state.loadedImages[index]) {
    applyLoaded(state.loadedImages[index]);
    return;
  }

  const image = new Image();
  image.src = photo.src;
  image.onload = () => {
    state.loadedImages[index] = image;
    if (state.photoIndex === index) {
      applyLoaded(image);
    }
  };
}

function switchPhoto() {
  const nextIndex = (state.photoIndex + 1) % PHOTOS.length;
  loadPhoto(nextIndex, true);
  showControlsTemporarily();
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    // Some mobile browsers (e.g. iOS Safari) restrict Fullscreen API
  }
}

document.addEventListener('fullscreenchange', () => {
  fsLabel.textContent = document.fullscreenElement ? 'Exit' : 'Full';
  setTimeout(() => buildGrid(false), 80);
});

// --- UI & Controls ---

function showControlsTemporarily() {
  if (state.uiHidden) return;
  controlPill.classList.remove('is-idle');
  clearTimeout(state.idleTimer);
  state.idleTimer = setTimeout(() => {
    if (!controlPill.matches(':hover')) {
      controlPill.classList.add('is-idle');
    }
  }, 3500);
}

function toggleHideUI() {
  state.uiHidden = !state.uiHidden;
  controlPill.classList.toggle('is-hidden', state.uiHidden);
  if (state.uiHidden) {
    uiToast.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      uiToast.classList.remove('visible');
    }, 2000);
  } else {
    uiToast.classList.remove('visible');
    showControlsTemporarily();
  }
}

btnSwitch.addEventListener('click', switchPhoto);

btnReplay.addEventListener('click', () => {
  triggerReplay();
  showControlsTemporarily();
});

btnBlink.addEventListener('click', () => {
  triggerBlink();
  showControlsTemporarily();
});

btnFullscreen.addEventListener('click', () => {
  toggleFullscreen();
  showControlsTemporarily();
});

btnHide.addEventListener('click', () => {
  toggleHideUI();
});

sliderCutoff.addEventListener('input', (e) => {
  state.bgCutoff = parseFloat(e.target.value);
  valCutoff.textContent = state.bgCutoff.toFixed(2);
  buildGrid(false);
  showControlsTemporarily();
});

sliderWind.addEventListener('input', (e) => {
  state.windStrength = parseFloat(e.target.value);
  valWind.textContent = state.windStrength.toFixed(2);
  showControlsTemporarily();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    triggerReplay();
  } else if (e.key === 'b' || e.key === 'B') {
    triggerBlink();
  } else if (e.key === 's' || e.key === 'S') {
    switchPhoto();
  } else if (e.key === 'f' || e.key === 'F') {
    toggleFullscreen();
  } else if (e.key === 'h' || e.key === 'H') {
    toggleHideUI();
  }
});

canvas.addEventListener('pointerdown', (e) => {
  state.mouseX = e.clientX;
  state.mouseY = e.clientY;
  state.mouseActive = true;
  state.pointerDownAt = performance.now();
  state.pointerDownX = e.clientX;
  state.pointerDownY = e.clientY;
  showControlsTemporarily();
});

canvas.addEventListener('pointermove', (e) => {
  state.mouseX = e.clientX;
  state.mouseY = e.clientY;
  state.mouseActive = true;
  showControlsTemporarily();
});

function handlePointerEnd(e) {
  const now = performance.now();
  const dt = now - state.pointerDownAt;
  const dist = Math.hypot(e.clientX - state.pointerDownX, e.clientY - state.pointerDownY);

  if (e.pointerType !== 'mouse') {
    state.mouseActive = false;
  }

  if (dt < 240 && dist < 12) {
    if (state.uiHidden && now - state.lastTapAt < 340) {
      toggleHideUI();
      state.lastTapAt = 0;
    } else {
      state.lastTapAt = now;
      triggerBlink(now);
    }
  }
}

canvas.addEventListener('pointerup', handlePointerEnd);
canvas.addEventListener('pointercancel', () => {
  state.mouseActive = false;
});
canvas.addEventListener('pointerleave', () => {
  state.mouseActive = false;
});

controlPill.addEventListener('pointerenter', () => {
  clearTimeout(state.idleTimer);
  controlPill.classList.remove('is-idle');
});

controlPill.addEventListener('pointerleave', () => {
  showControlsTemporarily();
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw === state.width && Math.abs(vh - state.height) < 80) {
    return;
  }
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => buildGrid(false), 120);
});

// --- Boot ---
(async () => {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }
  loadPhoto(0, true);
  showControlsTemporarily();
  requestAnimationFrame(render);
})();

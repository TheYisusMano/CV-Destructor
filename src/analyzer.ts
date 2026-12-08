import type { DetectedBox, ScreenAnalysisResult } from "./types";

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function detectTaskbarRow(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): number {
  const startY = Math.max(2, Math.floor(h * 0.86));
  const endY = Math.max(startY, Math.floor(h * 0.975));

  let bestY = h - 1;
  let bestScore = 0;

  for (let y = startY; y <= endY; y++) {
    let diffSum = 0;
    const prevRow = (y - 1) * w * 4;
    const currRow = y * w * 4;
    for (let x = 0; x < w; x += 2) {
      const i0 = prevRow + x * 4;
      const i1 = currRow + x * 4;
      diffSum +=
        Math.abs(rgba[i1] - rgba[i0]) +
        Math.abs(rgba[i1 + 1] - rgba[i0 + 1]) +
        Math.abs(rgba[i1 + 2] - rgba[i0 + 2]);
    }
    const avgStepDiff = diffSum / Math.max(1, Math.ceil(w / 2) * 3);

    // Verify below-seam region is relatively band-like (horizontal bar, not noisy photo)
    let belowDiff = 0;
    let belowCount = 0;
    for (let by = y + 1; by < h - 1; by++) {
      const rA = by * w * 4;
      const rB = (by + 1) * w * 4;
      for (let x = 0; x < w; x += 4) {
        const i0 = rA + x * 4;
        const i1 = rB + x * 4;
        belowDiff +=
          Math.abs(rgba[i1] - rgba[i0]) +
          Math.abs(rgba[i1 + 1] - rgba[i0 + 1]) +
          Math.abs(rgba[i1 + 2] - rgba[i0 + 2]);
        belowCount += 3;
      }
    }
    const belowVertJitter = belowCount > 0 ? belowDiff / belowCount : 99;
    const score = avgStepDiff - belowVertJitter * 0.4;

    if (avgStepDiff > 16 && score > bestScore) {
      bestScore = score;
      bestY = y;
    }
  }

  return bestScore > 12 ? bestY : h - 1;
}

function boxBlurRGB(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const n = w * h;
  const temp = new Float32Array(n * 3);
  const out = new Float32Array(n * 3);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const count = x1 - x0 + 1;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let kx = x0; kx <= x1; kx++) {
        const idx = (row + kx) * 4;
        sr += rgba[idx];
        sg += rgba[idx + 1];
        sb += rgba[idx + 2];
      }
      const o = (row + x) * 3;
      temp[o] = sr / count;
      temp[o + 1] = sg / count;
      temp[o + 2] = sb / count;
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      const count = y1 - y0 + 1;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let ky = y0; ky <= y1; ky++) {
        const idx = (ky * w + x) * 3;
        sr += temp[idx];
        sg += temp[idx + 1];
        sb += temp[idx + 2];
      }
      const o = (y * w + x) * 3;
      out[o] = sr / count;
      out[o + 1] = sg / count;
      out[o + 2] = sb / count;
    }
  }

  return out;
}

export function analyzeImagePixels(
  rgba: Uint8ClampedArray,
  workW: number,
  workH: number,
  targetWidth: number,
  targetHeight: number,
  sensitivity = 0.5
): ScreenAnalysisResult {
  if (workW < 8 || workH < 8) {
    return { boxes: [], floorY: targetHeight - 4, isFlatScene: false };
  }

  const sens = clamp(sensitivity, 0, 1);
  const floorRow = detectTaskbarRow(rgba, workW, workH);
  const scanH = Math.max(4, floorRow);

  // 1. Dominant background estimation (5-bit quantized RGB histogram)
  const buckets = new Int32Array(32 * 32 * 32);
  let bestBucket = 0;
  let bestBucketCount = 0;

  for (let y = 0; y < scanH; y++) {
    for (let x = 0; x < workW; x++) {
      const idx = (y * workW + x) * 4;
      const b =
        ((rgba[idx] >> 3) << 10) |
        ((rgba[idx + 1] >> 3) << 5) |
        (rgba[idx + 2] >> 3);
      const next = buckets[b] + 1;
      buckets[b] = next;
      if (next > bestBucketCount) {
        bestBucketCount = next;
        bestBucket = b;
      }
    }
  }

  const domR = ((bestBucket >> 10) & 31) * 8 + 4;
  const domG = ((bestBucket >> 5) & 31) * 8 + 4;
  const domB = (bestBucket & 31) * 8 + 4;

  let flatMatches = 0;
  const totalScan = workW * scanH;
  for (let y = 0; y < scanH; y++) {
    for (let x = 0; x < workW; x++) {
      const idx = (y * workW + x) * 4;
      const diff =
        Math.abs(rgba[idx] - domR) +
        Math.abs(rgba[idx + 1] - domG) +
        Math.abs(rgba[idx + 2] - domB);
      if (diff < 45) {
        flatMatches += 1;
      }
    }
  }

  const flatBgRatio = flatMatches / Math.max(1, totalScan);
  const isFlatScene = flatBgRatio >= 0.34;

  // 2. Smooth local background estimation
  const blurred = boxBlurRGB(rgba, workW, workH, 9);

  // 3. Foreground activation mask
  const active = new Uint8Array(workW * scanH);
  const sensOffset = (0.5 - sens) * 26;
  const domThresh = clamp(20 + sensOffset, 8, 48);
  const edgeThresh = clamp(28 + sensOffset, 12, 58);
  const photoThresh = clamp(32 + sensOffset * 1.15, 14, 64);

  for (let y = 1; y < scanH - 1; y++) {
    for (let x = 1; x < workW - 1; x++) {
      const p = y * workW + x;
      const idx = p * 4;
      const bIdx = p * 3;

      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      const idxL = (p - 1) * 4;
      const idxR = (p + 1) * 4;
      const idxU = (p - workW) * 4;
      const idxD = (p + workW) * 4;

      const gx =
        Math.abs(rgba[idxR] - rgba[idxL]) +
        Math.abs(rgba[idxR + 1] - rgba[idxL + 1]) +
        Math.abs(rgba[idxR + 2] - rgba[idxL + 2]);
      const gy =
        Math.abs(rgba[idxD] - rgba[idxU]) +
        Math.abs(rgba[idxD + 1] - rgba[idxU + 1]) +
        Math.abs(rgba[idxD + 2] - rgba[idxU + 2]);
      const grad = (gx + gy) / 6;

      if (isFlatScene) {
        const domDiff =
          (Math.abs(r - domR) + Math.abs(g - domG) + Math.abs(b - domB)) / 3;
        if (domDiff > domThresh || grad > edgeThresh) {
          active[p] = 1;
        }
      } else {
        const localDiff =
          (Math.abs(r - blurred[bIdx]) +
            Math.abs(g - blurred[bIdx + 1]) +
            Math.abs(b - blurred[bIdx + 2])) /
          3;
        if (grad * 0.55 + localDiff * 0.85 > photoThresh) {
          active[p] = 1;
        }
      }
    }
  }

  // 4. Morphological dilation (bridges icon image + text label underneath without merging separate rows)
  const rx = workW >= 320 ? 1 : 2;
  const ry = workW >= 320 ? 2 : 3;
  const dilated = new Uint8Array(workW * scanH);
  for (let y = 0; y < scanH; y++) {
    const y0 = Math.max(0, y - ry);
    const y1 = Math.min(scanH - 1, y + ry);
    for (let x = 0; x < workW; x++) {
      if (!active[y * workW + x]) continue;
      const x0 = Math.max(0, x - rx);
      const x1 = Math.min(workW - 1, x + rx);
      for (let dy = y0; dy <= y1; dy++) {
        const row = dy * workW;
        for (let dx = x0; dx <= x1; dx++) {
          dilated[row + dx] = 1;
        }
      }
    }
  }

  // 5. Connected-component flood fill
  const visited = new Uint8Array(workW * scanH);
  const stack = new Int32Array(workW * scanH);
  const scaleX = targetWidth / workW;
  const scaleY = targetHeight / workH;
  const pad = 4;

  const boxes: DetectedBox[] = [];

  for (let startIdx = 0; startIdx < dilated.length; startIdx++) {
    if (!dilated[startIdx] || visited[startIdx]) continue;

    let top = 0;
    stack[top++] = startIdx;
    visited[startIdx] = 1;

    let minX = workW;
    let maxX = 0;
    let minY = scanH;
    let maxY = 0;
    let count = 0;

    while (top > 0) {
      const curr = stack[--top];
      const cy = Math.floor(curr / workW);
      const cx = curr - cy * workW;

      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      count += 1;

      const neighbors = [
        cx > 0 ? curr - 1 : -1,
        cx < workW - 1 ? curr + 1 : -1,
        cy > 0 ? curr - workW : -1,
        cy < scanH - 1 ? curr + workW : -1,
      ];
      for (const nb of neighbors) {
        if (nb >= 0 && dilated[nb] && !visited[nb]) {
          visited[nb] = 1;
          stack[top++] = nb;
        }
      }
    }

    if (count < 10) continue;

    const x = Math.max(0, Math.floor(minX * scaleX) - pad);
    const y = Math.max(0, Math.floor(minY * scaleY) - pad);
    const maxFullX = Math.min(targetWidth, Math.ceil((maxX + 1) * scaleX) + pad);
    const maxFullY = Math.min(
      Math.round(floorRow * scaleY),
      Math.ceil((maxY + 1) * scaleY) + pad
    );
    const w = maxFullX - x;
    const h = maxFullY - y;

    if (w < 26 || h < 26) continue;
    if (w > targetWidth * 0.85 && h > targetHeight * 0.72) continue;

    boxes.push({ x, y, w, h });
  }

  // Sort by area descending and keep top 72 widgets for steady 60fps physics
  boxes.sort((a, b) => b.w * b.h - a.w * a.h);
  const limited = boxes.slice(0, 72);

  return {
    boxes: limited,
    floorY: clamp(Math.round(floorRow * scaleY), Math.round(targetHeight * 0.7), targetHeight - 2),
    isFlatScene,
  };
}

export function analyzeCanvasPanorama(
  sourceCanvas: HTMLCanvasElement,
  sensitivity = 0.5
): ScreenAnalysisResult {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW <= 0 || srcH <= 0) {
    return { boxes: [], floorY: srcH - 2, isFlatScene: false };
  }

  const workW = Math.min(480, srcW);
  const workH = Math.max(24, Math.round((srcH * workW) / srcW));

  const workCanvas = document.createElement("canvas");
  workCanvas.width = workW;
  workCanvas.height = workH;
  const workCtx = workCanvas.getContext("2d");
  if (!workCtx) {
    return { boxes: [], floorY: srcH - 2, isFlatScene: false };
  }

  workCtx.drawImage(sourceCanvas, 0, 0, workW, workH);
  const img = workCtx.getImageData(0, 0, workW, workH);
  return analyzeImagePixels(img.data, workW, workH, srcW, srcH, sensitivity);
}

export function inpaintBoxOnCanvas(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  bw: number,
  bh: number
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const x = clamp(Math.floor(bx), 0, cw - 1);
  const y = clamp(Math.floor(by), 0, ch - 1);
  const w = clamp(Math.ceil(bw), 1, cw - x);
  const h = clamp(Math.ceil(bh), 1, ch - y);

  const rx = Math.max(0, x - 2);
  const ry = Math.max(0, y - 2);
  const rw = Math.min(cw - rx, w + 4);
  const rh = Math.min(ch - ry, h + 4);

  const patch = ctx.getImageData(rx, ry, rw, rh);
  const data = patch.data;

  const getPixel = (px: number, py: number): [number, number, number] => {
    const cx = clamp(px, 0, rw - 1);
    const cy = clamp(py, 0, rh - 1);
    const i = (cy * rw + cx) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };

  const innerStartX = x - rx;
  const innerStartY = y - ry;
  const topBorderY = Math.max(0, innerStartY - 1);
  const botBorderY = Math.min(rh - 1, innerStartY + h);
  const leftBorderX = Math.max(0, innerStartX - 1);
  const rightBorderX = Math.min(rw - 1, innerStartX + w);

  for (let dy = 0; dy < h; dy++) {
    const py = innerStartY + dy;
    const ty = (dy + 0.5) / h;
    const wTop = 1 / Math.max(0.05, ty);
    const wBot = 1 / Math.max(0.05, 1 - ty);

    for (let dx = 0; dx < w; dx++) {
      const px = innerStartX + dx;
      const tx = (dx + 0.5) / w;
      const wLeft = 1 / Math.max(0.05, tx);
      const wRight = 1 / Math.max(0.05, 1 - tx);

      const [tr, tg, tb] = getPixel(px, topBorderY);
      const [br, bg, bb] = getPixel(px, botBorderY);
      const [lr, lg, lb] = getPixel(leftBorderX, py);
      const [rr, rg, rb] = getPixel(rightBorderX, py);

      const wSum = wTop + wBot + wLeft + wRight;
      const outIdx = (py * rw + px) * 4;
      data[outIdx] = Math.round((tr * wTop + br * wBot + lr * wLeft + rr * wRight) / wSum);
      data[outIdx + 1] = Math.round((tg * wTop + bg * wBot + lg * wLeft + rg * wRight) / wSum);
      data[outIdx + 2] = Math.round((tb * wTop + bb * wBot + lb * wLeft + rb * wRight) / wSum);
      data[outIdx + 3] = 255;
    }
  }

  ctx.putImageData(patch, rx, ry);
}

export function extractLocalBoxFromPatch(
  rgba: Uint8ClampedArray,
  patchW: number,
  patchH: number,
  seedX: number,
  seedY: number,
  originX: number,
  originY: number,
  fullW: number,
  fullH: number,
  allowFallback = true
): DetectedBox | null {
  const fallbackBox = (): DetectedBox | null => {
    if (!allowFallback) return null;
    const size = 76;
    const x = clamp(Math.round(originX + seedX - size * 0.5), 0, Math.max(0, fullW - size));
    const y = clamp(Math.round(originY + seedY - size * 0.5), 0, Math.max(0, fullH - size));
    return {
      x,
      y,
      w: Math.min(size, fullW - x),
      h: Math.min(size, fullH - y),
    };
  };

  if (patchW < 24 || patchH < 24) return fallbackBox();

  // 1. Estimate local background from outer 3px perimeter ring
  const bins = new Int32Array(32 * 32 * 32);
  let bestBin = 0;
  let bestBinCount = 0;

  for (let y = 0; y < patchH; y++) {
    const isRowEdge = y < 3 || y >= patchH - 3;
    for (let x = 0; x < patchW; x++) {
      if (!isRowEdge && x >= 3 && x < patchW - 3) continue;
      const idx = (y * patchW + x) * 4;
      const b =
        ((rgba[idx] >> 3) << 10) |
        ((rgba[idx + 1] >> 3) << 5) |
        (rgba[idx + 2] >> 3);
      const next = bins[b] + 1;
      bins[b] = next;
      if (next > bestBinCount) {
        bestBinCount = next;
        bestBin = b;
      }
    }
  }

  const bgR = ((bestBin >> 10) & 31) * 8 + 4;
  const bgG = ((bestBin >> 5) & 31) * 8 + 4;
  const bgB = (bestBin & 31) * 8 + 4;

  // 2. Build 2x2 downsampled active mask inside patch
  const step = 2;
  const gw = Math.max(8, Math.floor(patchW / step));
  const gh = Math.max(8, Math.floor(patchH / step));
  const active = new Uint8Array(gw * gh);

  for (let gy = 1; gy < gh - 1; gy++) {
    const py = gy * step;
    for (let gx = 1; gx < gw - 1; gx++) {
      const px = gx * step;
      const idx = (py * patchW + px) * 4;
      const idxR = (py * patchW + Math.min(patchW - 1, px + 2)) * 4;
      const idxD = (Math.min(patchH - 1, py + 2) * patchW + px) * 4;

      const bgDiff =
        (Math.abs(rgba[idx] - bgR) +
          Math.abs(rgba[idx + 1] - bgG) +
          Math.abs(rgba[idx + 2] - bgB)) /
        3;
      const grad =
        (Math.abs(rgba[idxR] - rgba[idx]) +
          Math.abs(rgba[idxR + 1] - rgba[idx + 1]) +
          Math.abs(rgba[idxR + 2] - rgba[idx + 2]) +
          Math.abs(rgba[idxD] - rgba[idx]) +
          Math.abs(rgba[idxD + 1] - rgba[idx + 1]) +
          Math.abs(rgba[idxD + 2] - rgba[idx + 2])) /
        6;

      if (bgDiff > 18 || grad > 20) {
        active[gy * gw + gx] = 1;
      }
    }
  }

  // 3. Small dilation (1x2) merges icon + label text cleanly
  const dilated = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.max(0, gy - 2);
    const y1 = Math.min(gh - 1, gy + 2);
    for (let gx = 0; gx < gw; gx++) {
      if (!active[gy * gw + gx]) continue;
      const x0 = Math.max(0, gx - 1);
      const x1 = Math.min(gw - 1, gx + 1);
      for (let dy = y0; dy <= y1; dy++) {
        for (let dx = x0; dx <= x1; dx++) {
          dilated[dy * gw + dx] = 1;
        }
      }
    }
  }

  // 4. Find nearest active cell to the strike point
  const seedGx = clamp(Math.round(seedX / step), 0, gw - 1);
  const seedGy = clamp(Math.round(seedY / step), 0, gh - 1);
  let bestSeed = -1;
  let bestDistSq = 16 * 16;

  for (let gy = Math.max(0, seedGy - 16); gy <= Math.min(gh - 1, seedGy + 16); gy++) {
    for (let gx = Math.max(0, seedGx - 16); gx <= Math.min(gw - 1, seedGx + 16); gx++) {
      const idx = gy * gw + gx;
      if (!dilated[idx]) continue;
      const d2 = (gx - seedGx) * (gx - seedGx) + (gy - seedGy) * (gy - seedGy);
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestSeed = idx;
      }
    }
  }

  if (bestSeed < 0) return fallbackBox();

  // 5. Flood fill just the struck element
  const visited = new Uint8Array(gw * gh);
  const stack = new Int32Array(gw * gh);
  let top = 0;
  stack[top++] = bestSeed;
  visited[bestSeed] = 1;

  let minX = gw;
  let maxX = 0;
  let minY = gh;
  let maxY = 0;
  let count = 0;

  while (top > 0) {
    const curr = stack[--top];
    const gy = Math.floor(curr / gw);
    const gx = curr - gy * gw;
    if (gx < minX) minX = gx;
    if (gx > maxX) maxX = gx;
    if (gy < minY) minY = gy;
    if (gy > maxY) maxY = gy;
    count += 1;

    const nbs = [
      gx > 0 ? curr - 1 : -1,
      gx < gw - 1 ? curr + 1 : -1,
      gy > 0 ? curr - gw : -1,
      gy < gh - 1 ? curr + gw : -1,
    ];
    for (const nb of nbs) {
      if (nb >= 0 && dilated[nb] && !visited[nb]) {
        visited[nb] = 1;
        stack[top++] = nb;
      }
    }
  }

  if (count < 12) return fallbackBox();

  const pad = 4;
  const x = clamp(Math.floor(originX + minX * step) - pad, 0, fullW - 1);
  const y = clamp(Math.floor(originY + minY * step) - pad, 0, fullH - 1);
  const maxFullX = clamp(Math.ceil(originX + (maxX + 1) * step) + pad, x + 1, fullW);
  const maxFullY = clamp(Math.ceil(originY + (maxY + 1) * step) + pad, y + 1, fullH);
  const w = maxFullX - x;
  const h = maxFullY - y;

  if (w < 26 || h < 26 || w > patchW * 0.9 || h > patchH * 0.9) {
    return fallbackBox();
  }

  return { x, y, w, h, label: "Detectado" };
}

export function extractLocalBoxAtPoint(
  canvas: HTMLCanvasElement,
  cx: number,
  cy: number,
  allowFallback = true
): DetectedBox | null {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) return null;

  const patchSize = 180;
  const ox = clamp(Math.round(cx - patchSize * 0.5), 0, Math.max(0, canvas.width - 1));
  const oy = clamp(Math.round(cy - patchSize * 0.5), 0, Math.max(0, canvas.height - 1));
  const pw = Math.min(patchSize, canvas.width - ox);
  const ph = Math.min(patchSize, canvas.height - oy);
  if (pw < 24 || ph < 24) return null;

  const img = ctx.getImageData(ox, oy, pw, ph);
  return extractLocalBoxFromPatch(
    img.data,
    pw,
    ph,
    cx - ox,
    cy - oy,
    ox,
    oy,
    canvas.width,
    canvas.height,
    allowFallback
  );
}

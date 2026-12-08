import { describe, expect, it } from "vitest";
import { analyzeImagePixels, extractLocalBoxFromPatch } from "./analyzer";

function createRGBA(
  w: number,
  h: number,
  bg: [number, number, number]
): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    arr[i * 4] = bg[0];
    arr[i * 4 + 1] = bg[1];
    arr[i * 4 + 2] = bg[2];
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

function fillRect(
  arr: Uint8ClampedArray,
  w: number,
  h: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  color: [number, number, number]
): void {
  for (let y = Math.max(0, ry); y < Math.min(h, ry + rh); y++) {
    for (let x = Math.max(0, rx); x < Math.min(w, rx + rw); x++) {
      const i = (y * w + x) * 4;
      arr[i] = color[0];
      arr[i + 1] = color[1];
      arr[i + 2] = color[2];
      arr[i + 3] = 255;
    }
  }
}

describe("analyzeImagePixels", () => {
  it("detects taskbar seam and isolates desktop icons merged with their labels", () => {
    const w = 160;
    const h = 90;
    const targetW = 1280;
    const targetH = 720;

    // Dark blue desktop wallpaper
    const rgba = createRGBA(w, h, [20, 42, 84]);

    // Bottom taskbar at row 84..89 (93.3% down)
    fillRect(rgba, w, h, 0, 84, w, 6, [12, 14, 18]);

    // Icon 1 + label 2px below (should merge into 1 unified widget)
    fillRect(rgba, w, h, 10, 10, 12, 12, [250, 190, 40]);
    fillRect(rgba, w, h, 10, 24, 14, 3, [235, 240, 250]);

    // Icon 2 spaced well below
    fillRect(rgba, w, h, 10, 44, 12, 12, [60, 210, 120]);
    fillRect(rgba, w, h, 10, 58, 14, 3, [235, 240, 250]);

    const res = analyzeImagePixels(rgba, w, h, targetW, targetH, 0.5);
    expect(res.isFlatScene).toBe(true);
    expect(res.floorY).toBeGreaterThanOrEqual(Math.round(82 * (targetH / h)));
    expect(res.floorY).toBeLessThan(targetH);
    expect(res.boxes.length).toBe(2);
  });

  it("detects multiple web cards on a flat webpage screenshot", () => {
    const w = 200;
    const h = 120;
    const rgba = createRGBA(w, h, [248, 250, 252]);

    // Header bar
    fillRect(rgba, w, h, 12, 8, 176, 14, [30, 41, 59]);
    // 3 video/content cards
    fillRect(rgba, w, h, 14, 34, 48, 34, [239, 68, 68]);
    fillRect(rgba, w, h, 76, 34, 48, 34, [59, 130, 246]);
    fillRect(rgba, w, h, 138, 34, 48, 34, [16, 185, 129]);

    const res = analyzeImagePixels(rgba, w, h, 1600, 960, 0.5);
    expect(res.isFlatScene).toBe(true);
    expect(res.boxes.length).toBeGreaterThanOrEqual(4);
  });
});

describe("extractLocalBoxFromPatch", () => {
  it("isolates a struck icon inside a local patch on demand", () => {
    const pw = 180;
    const ph = 180;
    const rgba = createRGBA(pw, ph, [18, 28, 48]);

    // 52x60 app icon centered near (90, 90)
    fillRect(rgba, pw, ph, 64, 58, 52, 52, [245, 158, 11]);
    fillRect(rgba, pw, ph, 68, 113, 44, 8, [240, 244, 248]);

    const box = extractLocalBoxFromPatch(rgba, pw, ph, 90, 86, 300, 200, 1280, 720);
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(354);
    expect(box!.y).toBeGreaterThanOrEqual(248);
    expect(box!.w).toBeGreaterThanOrEqual(44);
    expect(box!.w).toBeLessThanOrEqual(80);
    expect(box!.h).toBeGreaterThanOrEqual(52);
    expect(box!.label).toBe("Detectado");
  });

  it("carves a fallback chunk when striking uniform background", () => {
    const pw = 180;
    const ph = 180;
    const rgba = createRGBA(pw, ph, [24, 34, 54]);

    const box = extractLocalBoxFromPatch(rgba, pw, ph, 90, 90, 400, 300, 1280, 720);
    expect(box).not.toBeNull();
    expect(box!.w).toBe(76);
    expect(box!.h).toBe(76);
  });

  it("returns null on uniform background when allowFallback is false", () => {
    const pw = 180;
    const ph = 180;
    const rgba = createRGBA(pw, ph, [24, 34, 54]);

    const box = extractLocalBoxFromPatch(
      rgba,
      pw,
      ph,
      90,
      90,
      400,
      300,
      1280,
      720,
      false
    );
    expect(box).toBeNull();
  });
});

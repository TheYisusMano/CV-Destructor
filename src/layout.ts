import type { Point2D } from "./types";

export function fitDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: maxWidth, height: maxHeight };
  }
  const scale = Math.min(1, maxWidth / srcWidth, maxHeight / srcHeight);
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

export function mapClientPointToCanvas(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  canvasWidth: number,
  canvasHeight: number
): Point2D {
  if (rect.width <= 0 || rect.height <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return { x: canvasWidth * 0.5, y: canvasHeight * 0.5 };
  }

  const canvasAspect = canvasWidth / canvasHeight;
  const rectAspect = rect.width / rect.height;

  let drawW = rect.width;
  let drawH = rect.height;
  let offsetX = 0;
  let offsetY = 0;

  if (rectAspect > canvasAspect) {
    drawW = rect.height * canvasAspect;
    offsetX = (rect.width - drawW) * 0.5;
  } else {
    drawH = rect.width / canvasAspect;
    offsetY = (rect.height - drawH) * 0.5;
  }

  const nx = (clientX - rect.left - offsetX) / drawW;
  const ny = (clientY - rect.top - offsetY) / drawH;
  return {
    x: Math.max(0, Math.min(canvasWidth, nx * canvasWidth)),
    y: Math.max(0, Math.min(canvasHeight, ny * canvasHeight)),
  };
}

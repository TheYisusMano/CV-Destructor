import { describe, expect, it } from "vitest";
import { fitDimensions, mapClientPointToCanvas } from "./layout";

describe("fitDimensions", () => {
  it("keeps resolutions smaller than max untouched", () => {
    expect(fitDimensions(1366, 768, 1920, 1080)).toEqual({ width: 1366, height: 768 });
  });

  it("downscales 4K preserving exact 16:9 aspect ratio", () => {
    expect(fitDimensions(3840, 2160, 1920, 1080)).toEqual({ width: 1920, height: 1080 });
  });

  it("downscales ultrawide monitors proportionally", () => {
    expect(fitDimensions(3440, 1440, 1920, 1080)).toEqual({ width: 1920, height: 804 });
  });
});

describe("mapClientPointToCanvas", () => {
  it("maps center click cleanly with horizontal letterboxing", () => {
    const pt = mapClientPointToCanvas(
      500,
      250,
      { left: 0, top: 0, width: 1000, height: 500 },
      1280,
      720
    );
    expect(pt.x).toBeCloseTo(640);
    expect(pt.y).toBeCloseTo(360);
  });

  it("clamps clicks outside letterboxed image edge cleanly", () => {
    const pt = mapClientPointToCanvas(
      0,
      250,
      { left: 0, top: 0, width: 1200, height: 500 },
      1000,
      1000
    );
    expect(pt.x).toBe(0);
    expect(pt.y).toBeCloseTo(500);
  });
});

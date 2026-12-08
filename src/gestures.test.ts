import { describe, expect, it } from "vitest";
import { analyzeSingleHand, GestureEngine, projectLandmarks } from "./gestures";
import type { LandmarkPoint } from "./types";

function makeHandLandmarks(opts: {
  cx?: number;
  cy?: number;
  scale?: number;
  index?: boolean;
  middle?: boolean;
  ring?: boolean;
  pinky?: boolean;
  thumb?: boolean;
  indexForwardZ?: boolean;
}): LandmarkPoint[] {
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.6;
  const s = opts.scale ?? 0.12;

  const pts: LandmarkPoint[] = Array.from({ length: 21 }, () => ({
    x: cx,
    y: cy,
    z: 0,
  }));

  // Wrist at bottom of hand
  pts[0] = { x: cx, y: cy + s * 0.8, z: 0 };

  // Thumb
  pts[1] = { x: cx - s * 0.25, y: cy + s * 0.5, z: 0 };
  pts[2] = { x: cx - s * 0.4, y: cy + s * 0.25, z: 0 };
  pts[3] = { x: cx - s * 0.5, y: cy + s * 0.1, z: 0 };
  pts[4] = opts.thumb
    ? { x: cx - s * 0.85, y: cy - s * 0.1, z: 0 }
    : { x: cx - s * 0.25, y: cy + s * 0.1, z: 0 };

  const placeFinger = (
    baseIdx: number,
    offsetX: number,
    extended: boolean,
    forwardZ = false
  ): void => {
    pts[baseIdx] = { x: cx + offsetX, y: cy, z: 0 };
    if (extended && forwardZ) {
      // Pointing straight toward the camera (-z): 2D foreshortened, 3D extended
      pts[baseIdx + 1] = { x: cx + offsetX, y: cy - s * 0.12, z: -s * 0.45 };
      pts[baseIdx + 2] = { x: cx + offsetX, y: cy - s * 0.16, z: -s * 0.82 };
      pts[baseIdx + 3] = { x: cx + offsetX, y: cy - s * 0.2, z: -s * 1.18 };
      return;
    }

    pts[baseIdx + 1] = { x: cx + offsetX, y: cy - s * 0.45, z: 0 };
    pts[baseIdx + 2] = extended
      ? { x: cx + offsetX, y: cy - s * 0.8, z: 0 }
      : { x: cx + offsetX, y: cy - s * 0.12, z: 0 };
    pts[baseIdx + 3] = extended
      ? { x: cx + offsetX, y: cy - s * 1.15, z: 0 }
      : { x: cx + offsetX, y: cy + s * 0.22, z: 0 };
  };

  placeFinger(5, -s * 0.3, Boolean(opts.index), Boolean(opts.indexForwardZ));
  placeFinger(9, 0, Boolean(opts.middle));
  placeFinger(13, s * 0.3, Boolean(opts.ring));
  placeFinger(17, s * 0.55, Boolean(opts.pinky));

  return pts;
}

describe("projectLandmarks", () => {
  it("mirrors X coordinate when mirror=true", () => {
    const projected = projectLandmarks([{ x: 0.25, y: 0.5, z: 0 }], 1000, 500, true);
    expect(projected[0].x).toBeCloseTo(750);
    expect(projected[0].y).toBeCloseTo(250);
  });
});

describe("analyzeSingleHand", () => {
  it("detects open palm, laser pointing, and closed fist accurately", () => {
    const open = analyzeSingleHand(
      makeHandLandmarks({ index: true, middle: true, ring: true, pinky: true, thumb: true }),
      1280,
      720,
      true
    );
    expect(open.isOpenPalm).toBe(true);
    expect(open.isLaserPose).toBe(false);
    expect(open.isFist).toBe(false);

    const laser = analyzeSingleHand(
      makeHandLandmarks({ index: true }),
      1280,
      720,
      true
    );
    expect(laser.isLaserPose).toBe(true);
    expect(laser.isOpenPalm).toBe(false);

    const fist = analyzeSingleHand(makeHandLandmarks({}), 1280, 720, true);
    expect(fist.isFist).toBe(true);
    expect(fist.isOpenPalm).toBe(false);
  });

  it("still detects laser pose when index finger points directly toward camera in 3D", () => {
    const forwardLaser = analyzeSingleHand(
      makeHandLandmarks({ index: true, indexForwardZ: true }),
      1280,
      720,
      true
    );
    expect(forwardLaser.isLaserPose).toBe(true);
    expect(forwardLaser.fingerExtended[1]).toBe(true);
    // Aim locks onto fingertip when foreshortened
    expect(forwardLaser.aimTarget.x).toBeCloseTo(forwardLaser.indexTip.x);
    expect(forwardLaser.aimTarget.y).toBeCloseTo(forwardLaser.indexTip.y);
  });
});

describe("GestureEngine", () => {
  it("charges with open palm and blasts on confirmed 2-frame fist snap", () => {
    const engine = new GestureEngine();
    const open = makeHandLandmarks({ index: true, middle: true, ring: true, pinky: true });
    const fist = makeHandLandmarks({});

    let t = 1000;
    let out = engine.update([open], 1280, 720, true, t, 0.05);
    for (let i = 0; i < 6; i++) {
      t += 50;
      out = engine.update([open], 1280, 720, true, t, 0.05);
    }
    expect(out.power).toBe("charging");
    expect(out.chargeLevel).toBeGreaterThan(0.3);

    // 1-frame fist hiccup should NOT fire immediately
    t += 33;
    out = engine.update([fist], 1280, 720, true, t, 0.033);
    expect(out.blasts).toHaveLength(0);

    // 2nd consecutive fist frame confirms and detonates orb
    t += 33;
    out = engine.update([fist], 1280, 720, true, t, 0.033);
    expect(out.blasts).toHaveLength(1);
    expect(out.blasts[0].kind).toBe("orb");
    expect(out.chargeLevel).toBe(0);

    // Cooldown prevents immediate re-trigger
    t += 100;
    out = engine.update([fist], 1280, 720, true, t, 0.05);
    expect(out.blasts).toHaveLength(0);
  });

  it("triggers supercharge when two open palms are close together", () => {
    const engine = new GestureEngine();
    const left = makeHandLandmarks({
      cx: 0.44,
      cy: 0.55,
      index: true,
      middle: true,
      ring: true,
      pinky: true,
    });
    const right = makeHandLandmarks({
      cx: 0.56,
      cy: 0.55,
      index: true,
      middle: true,
      ring: true,
      pinky: true,
    });

    let t = 1000;
    let out = engine.update([left, right], 1280, 720, true, t, 0.05);
    for (let i = 0; i < 6; i++) {
      t += 50;
      out = engine.update([left, right], 1280, 720, true, t, 0.05);
    }
    expect(out.power).toBe("supercharging");
    expect(out.chargeCenter).not.toBeNull();

    const fist = makeHandLandmarks({ cx: 0.5, cy: 0.55 });
    t += 33;
    engine.update([fist], 1280, 720, true, t, 0.033);
    t += 33;
    out = engine.update([fist], 1280, 720, true, t, 0.033);
    expect(out.blasts).toHaveLength(1);
    expect(out.blasts[0].kind).toBe("super");
  });

  it("emits continuous laser and bridges brief 1-frame detection dips via hysteresis", () => {
    const engine = new GestureEngine();
    const laserHand = makeHandLandmarks({ cx: 0.5, cy: 0.5, index: true });
    // Slightly noisy frame where ring curls loosely & index remains extended
    const dipHand = makeHandLandmarks({ cx: 0.5, cy: 0.5, index: true, middle: true });

    let out = engine.update([laserHand], 1280, 720, true, 1000, 0.033);
    expect(out.power).toBe("laser");
    expect(out.laser).not.toBeNull();

    // 40ms later brief 1-frame finger noise shouldn't drop laser immediately
    out = engine.update([dipHand], 1280, 720, true, 1040, 0.04);
    expect(out.power).toBe("laser");
    expect(out.laser).not.toBeNull();
  });

  it("ignores single-frame scale jitter and only triggers punch on sustained surge", () => {
    const engine = new GestureEngine();
    const baseFist = makeHandLandmarks({ scale: 0.09 });
    const slightJitter = makeHandLandmarks({ scale: 0.098 });

    // First 6 frames steady + tiny jitter must not trigger phantom punch
    let t = 1000;
    for (let i = 0; i < 8; i++) {
      t += 33;
      const out = engine.update(
        [i === 7 ? slightJitter : baseFist],
        1280,
        720,
        true,
        t,
        0.033
      );
      expect(out.blasts).toHaveLength(0);
    }

    // Genuine sustained punch surge across multiple frames toward camera
    const scales = [0.11, 0.135, 0.165, 0.19];
    let fired = 0;
    for (const sc of scales) {
      t += 35;
      const out = engine.update(
        [makeHandLandmarks({ scale: sc })],
        1280,
        720,
        true,
        t,
        0.035
      );
      fired += out.blasts.length;
    }
    expect(fired).toBe(1);
  });

  it("triggers hammer strike on rapid downward chop and never leaks laser in hammer mode", () => {
    const engine = new GestureEngine();
    const ys = [0.25, 0.26, 0.27, 0.34, 0.45, 0.58];
    let t = 1000;
    let hammerHits = 0;

    for (const cy of ys) {
      t += 35;
      const hand = makeHandLandmarks({ cx: 0.5, cy, index: true });
      const out = engine.update([hand], 1280, 720, true, t, 0.035, undefined, "hammer");
      expect(out.power).toBe("hammer");
      expect(out.laser).toBeNull();
      hammerHits += out.blasts.filter((b) => b.kind === "hammer").length;
    }

    expect(hammerHits).toBe(1);
  });
});

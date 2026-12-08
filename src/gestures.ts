import type {
  ActivePower,
  BlastEvent,
  GestureFrameOutput,
  HandPose,
  LandmarkPoint,
  LaserTick,
  Point2D,
  ToolMode,
} from "./types";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface FingerEval {
  extended: boolean;
  strictlyExtended: boolean;
  curled: boolean;
}

interface ScaleSample {
  timeMs: number;
  scale: number;
}

interface PosSample {
  timeMs: number;
  y: number;
}

function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function dist3D(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function sub3D(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cosSim3D(a: Vec3, b: Vec3): number {
  const la = Math.hypot(a.x, a.y, a.z);
  const lb = Math.hypot(b.x, b.y, b.z);
  if (la < 1e-6 || lb < 1e-6) return 0;
  return (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function evaluateFinger3D(
  pts3d: Vec3[],
  mcpIdx: number,
  pipIdx: number,
  dipIdx: number,
  tipIdx: number
): FingerEval {
  const wrist = pts3d[0];
  const v1 = sub3D(pts3d[pipIdx], pts3d[mcpIdx]);
  const v2 = sub3D(pts3d[dipIdx], pts3d[pipIdx]);
  const v3 = sub3D(pts3d[tipIdx], pts3d[dipIdx]);

  const straightness = (cosSim3D(v1, v2) + cosSim3D(v2, v3)) * 0.5;
  const wristToMcp = Math.max(1e-5, dist3D(wrist, pts3d[mcpIdx]));
  const wristRatio = dist3D(wrist, pts3d[tipIdx]) / wristToMcp;

  const extended =
    (straightness > 0.5 && wristRatio > 1.32) ||
    (wristRatio > 1.56 && straightness > 0.25);

  const strictlyExtended = straightness > 0.6 && wristRatio > 1.46;
  const curled = wristRatio < 1.38 || straightness < 0.36;

  return { extended, strictlyExtended, curled };
}

export function projectLandmarks(
  landmarks: LandmarkPoint[],
  width: number,
  height: number,
  mirror: boolean
): Point2D[] {
  return landmarks.map((lm) => ({
    x: (mirror ? 1 - lm.x : lm.x) * width,
    y: lm.y * height,
  }));
}

export function analyzeSingleHand(
  landmarks: LandmarkPoint[],
  width: number,
  height: number,
  mirror: boolean,
  worldLandmarks?: LandmarkPoint[]
): HandPose {
  const pts = projectLandmarks(landmarks, width, height, mirror);
  const pts3d: Vec3[] =
    worldLandmarks && worldLandmarks.length === 21
      ? worldLandmarks
      : landmarks.map((lm) => ({
          x: lm.x * width,
          y: lm.y * height,
          z: lm.z * width,
        }));

  const indexEval = evaluateFinger3D(pts3d, 5, 6, 7, 8);
  const middleEval = evaluateFinger3D(pts3d, 9, 10, 11, 12);
  const ringEval = evaluateFinger3D(pts3d, 13, 14, 15, 16);
  const pinkyEval = evaluateFinger3D(pts3d, 17, 18, 19, 20);

  const thumbExt =
    dist3D(pts3d[4], pts3d[17]) > dist3D(pts3d[2], pts3d[17]) * 1.12;

  const fingerExtended: [boolean, boolean, boolean, boolean, boolean] = [
    thumbExt,
    indexEval.extended,
    middleEval.extended,
    ringEval.extended,
    pinkyEval.extended,
  ];

  const extendedCount = fingerExtended.filter(Boolean).length;

  const curledOtherCount =
    Number(middleEval.curled) +
    Number(ringEval.curled) +
    Number(pinkyEval.curled);

  const isLaserPose =
    indexEval.extended &&
    !middleEval.strictlyExtended &&
    !ringEval.strictlyExtended &&
    !pinkyEval.strictlyExtended &&
    curledOtherCount >= 2;

  const mainExtendedCount =
    Number(indexEval.extended) +
    Number(middleEval.extended) +
    Number(ringEval.extended) +
    Number(pinkyEval.extended);

  const isOpenPalm = !isLaserPose && mainExtendedCount >= 3;

  const isFist =
    !indexEval.extended &&
    !middleEval.extended &&
    !ringEval.extended &&
    !pinkyEval.extended &&
    indexEval.curled &&
    middleEval.curled &&
    ringEval.curled &&
    pinkyEval.curled;

  const palmIndices = [0, 5, 9, 13, 17];
  let palmX = 0;
  let palmY = 0;
  for (const idx of palmIndices) {
    palmX += pts[idx].x;
    palmY += pts[idx].y;
  }
  const palm: Point2D = {
    x: palmX / palmIndices.length,
    y: palmY / palmIndices.length,
  };

  const scale = Math.max(12, dist2D(pts[0], pts[9]));
  const indexTip = pts[8];
  const indexPip = pts[6];
  const indexMcp = pts[5];

  let aimTarget: Point2D = { ...palm };
  if (isLaserPose) {
    const fullLen = dist2D(indexTip, indexMcp);
    const dx = indexTip.x - indexPip.x;
    const dy = indexTip.y - indexPip.y;
    const len = Math.hypot(dx, dy);
    if (fullLen < scale * 0.55 || len < 8) {
      // Pointing directly toward screen/camera: lock beam right onto fingertip
      aimTarget = { ...indexTip };
    } else {
      const reach = clamp(scale * 1.15, 48, 150);
      aimTarget = {
        x: clamp(indexTip.x + (dx / len) * reach, 16, width - 16),
        y: clamp(indexTip.y + (dy / len) * reach, 16, height - 16),
      };
    }
  }

  return {
    palm,
    indexTip,
    aimTarget,
    scale,
    landmarksCanvas: pts,
    fingerExtended,
    extendedCount,
    isLaserPose,
    isOpenPalm,
    isFist,
  };
}

export class GestureEngine {
  private chargeLevel = 0;
  private smoothedScale: number | null = null;
  private prevRawScale: number | null = null;
  private scaleHistory: ScaleSample[] = [];
  private yHistory: PosSample[] = [];
  private consecutiveGrowFrames = 0;
  private downwardChopFrames = 0;
  private fistFrames = 0;
  private openFramesRecently = 0;
  private framesTracked = 0;
  private lastHandSeenMs = -1000;

  private smoothedTarget: Point2D | null = null;
  private aimVelocity: Point2D = { x: 0, y: 0 };
  private lastFireTimeMs = -1000;
  private lastLaserSeenMs = -1000;
  private wasCharging = false;
  private wasSuperCharging = false;
  private lastPowerMode: ActivePower = "idle";

  reset(): void {
    this.chargeLevel = 0;
    this.smoothedScale = null;
    this.prevRawScale = null;
    this.scaleHistory = [];
    this.yHistory = [];
    this.consecutiveGrowFrames = 0;
    this.downwardChopFrames = 0;
    this.fistFrames = 0;
    this.openFramesRecently = 0;
    this.framesTracked = 0;
    this.lastHandSeenMs = -1000;
    this.smoothedTarget = null;
    this.aimVelocity = { x: 0, y: 0 };
    this.lastFireTimeMs = -1000;
    this.lastLaserSeenMs = -1000;
    this.wasCharging = false;
    this.wasSuperCharging = false;
    this.lastPowerMode = "idle";
  }

  update(
    rawHands: LandmarkPoint[][],
    width: number,
    height: number,
    mirror: boolean,
    nowMs: number,
    dtSec: number,
    worldHands?: LandmarkPoint[][],
    toolMode: ToolMode = "powers"
  ): GestureFrameOutput {
    const dt = clamp(dtSec, 0.004, 0.25);
    const hands = rawHands
      .slice(0, 2)
      .map((lm, i) =>
        analyzeSingleHand(lm, width, height, mirror, worldHands?.[i])
      );

    const blasts: BlastEvent[] = [];
    let laser: LaserTick | null = null;
    let power: ActivePower = toolMode === "hammer" ? "hammer" : "idle";
    let chargeCenter: Point2D | null = null;
    let label = hands.length === 0 ? "Sin manos" : toolMode === "hammer" ? "Martillo listo" : "Mano lista";

    if (hands.length === 0) {
      this.chargeLevel = Math.max(0, this.chargeLevel - dt * 1.8);
      this.aimVelocity = { x: 0, y: 0 };
      if (nowMs - this.lastHandSeenMs > 180) {
        this.framesTracked = 0;
        this.smoothedScale = null;
        this.prevRawScale = null;
        this.scaleHistory = [];
        this.yHistory = [];
        this.consecutiveGrowFrames = 0;
        this.downwardChopFrames = 0;
        this.fistFrames = 0;
        this.openFramesRecently = 0;
        this.wasCharging = false;
        this.wasSuperCharging = false;
        this.lastPowerMode = "idle";
      }
      return {
        power,
        chargeLevel: this.chargeLevel,
        chargeCenter: null,
        aimTarget: this.smoothedTarget,
        aimVelocity: { ...this.aimVelocity },
        hands,
        blasts,
        laser,
        label,
      };
    }

    this.lastHandSeenMs = nowMs;
    this.framesTracked += 1;

    const primary = hands[0];
    this.fistFrames = primary.isFist ? this.fistFrames + 1 : 0;
    if (primary.isOpenPalm) {
      this.openFramesRecently = 6;
    } else if (this.openFramesRecently > 0) {
      this.openFramesRecently -= 1;
    }

    const twoOpenPalms =
      hands.length === 2 && hands[0].isOpenPalm && hands[1].isOpenPalm;
    const avgScale =
      hands.length === 2 ? (hands[0].scale + hands[1].scale) * 0.5 : primary.scale;
    const handsClose =
      toolMode === "powers" &&
      twoOpenPalms &&
      dist2D(hands[0].palm, hands[1].palm) < avgScale * 2.8;

    const currentCenter: Point2D = handsClose
      ? {
          x: (hands[0].palm.x + hands[1].palm.x) * 0.5,
          y: (hands[0].palm.y + hands[1].palm.y) * 0.5,
        }
      : toolMode === "powers" && primary.isLaserPose
        ? primary.aimTarget
        : primary.palm;

    if (!this.smoothedTarget) {
      this.smoothedTarget = { ...currentCenter };
      this.aimVelocity = { x: 0, y: 0 };
    } else {
      const prevX = this.smoothedTarget.x;
      const prevY = this.smoothedTarget.y;
      const moveDist = dist2D(this.smoothedTarget, currentCenter);
      const speedRatio = clamp(moveDist / Math.max(18, avgScale), 0, 1);
      const baseAlpha = toolMode === "hammer" ? 0.36 : primary.isLaserPose ? 0.34 : 0.28;
      const alpha = baseAlpha + speedRatio * 0.38;
      this.smoothedTarget = {
        x: prevX + (currentCenter.x - prevX) * alpha,
        y: prevY + (currentCenter.y - prevY) * alpha,
      };
      this.aimVelocity = {
        x: (this.smoothedTarget.x - prevX) / dt,
        y: (this.smoothedTarget.y - prevY) / dt,
      };
    }

    // Track downward velocity window for hammer chop detection
    this.yHistory.push({ timeMs: nowMs, y: this.smoothedTarget.y });
    while (this.yHistory.length > 0 && nowMs - this.yHistory[0].timeMs > 200) {
      this.yHistory.shift();
    }
    if (this.aimVelocity.y > Math.max(240, height * 0.32)) {
      this.downwardChopFrames += 1;
    } else {
      this.downwardChopFrames = 0;
    }

    let maxDownwardDrop = 0;
    for (const s of this.yHistory) {
      if (nowMs - s.timeMs >= 45) {
        maxDownwardDrop = Math.max(maxDownwardDrop, this.smoothedTarget.y - s.y);
      }
    }

    // Track sustained scale growth over an 80-220ms window to suppress 1-frame jitter
    if (this.smoothedScale === null) {
      this.smoothedScale = avgScale;
    } else {
      this.smoothedScale = this.smoothedScale * 0.65 + avgScale * 0.35;
    }

    if (this.prevRawScale !== null && avgScale > this.prevRawScale * 1.015) {
      this.consecutiveGrowFrames += 1;
    } else {
      this.consecutiveGrowFrames = 0;
    }
    this.prevRawScale = avgScale;

    this.scaleHistory.push({ timeMs: nowMs, scale: this.smoothedScale });
    while (
      this.scaleHistory.length > 0 &&
      nowMs - this.scaleHistory[0].timeMs > 230
    ) {
      this.scaleHistory.shift();
    }

    let windowGrowthRatio = 1;
    for (const sample of this.scaleHistory) {
      const age = nowMs - sample.timeMs;
      if (age >= 70 && sample.scale > 1) {
        windowGrowthRatio = Math.max(
          windowGrowthRatio,
          this.smoothedScale / sample.scale
        );
      }
    }

    const cooldownReady = nowMs - this.lastFireTimeMs > (toolMode === "hammer" ? 460 : 620);
    const sustainedChargeThrust =
      this.framesTracked >= 6 &&
      this.consecutiveGrowFrames >= 2 &&
      windowGrowthRatio > 1.24;
    const sustainedPunchThrust =
      this.framesTracked >= 8 &&
      this.consecutiveGrowFrames >= 2 &&
      windowGrowthRatio > 1.32;

    // Hammer tool mode: chop downward, surge fist forward, or snap fist from open palm
    if (toolMode === "hammer") {
      this.chargeLevel = 0;
      this.wasCharging = false;
      this.wasSuperCharging = false;

      const downwardSwing =
        this.framesTracked >= 5 &&
        this.downwardChopFrames >= 2 &&
        maxDownwardDrop > Math.max(40, height * 0.055);
      const fistSnapStrike =
        this.framesTracked >= 5 && this.openFramesRecently > 0 && this.fistFrames >= 2;

      if (cooldownReady && (downwardSwing || sustainedPunchThrust || fistSnapStrike)) {
        const hitPower = downwardSwing ? 1.25 : 1.1;
        blasts.push({
          x: this.smoothedTarget.x,
          y: this.smoothedTarget.y,
          power: hitPower,
          kind: "hammer",
        });
        this.lastFireTimeMs = nowMs;
        this.downwardChopFrames = 0;
        this.yHistory = [];
        this.scaleHistory = [];
        this.openFramesRecently = 0;
        label = "¡MARTILLAZO!";
      }

      this.lastPowerMode = "hammer";
      return {
        power: "hammer",
        chargeLevel: 0,
        chargeCenter: null,
        aimTarget: { ...this.smoothedTarget },
        aimVelocity: { ...this.aimVelocity },
        hands,
        blasts,
        laser: null,
        label,
      };
    }

    // 1. Continuous laser pose with 130ms dropout hysteresis
    const keepLaserFromHysteresis =
      this.lastPowerMode === "laser" &&
      nowMs - this.lastLaserSeenMs < 130 &&
      primary.fingerExtended[1] &&
      !primary.isOpenPalm &&
      !primary.isFist &&
      !handsClose;

    if ((primary.isLaserPose && !handsClose) || keepLaserFromHysteresis) {
      if (primary.isLaserPose) {
        this.lastLaserSeenMs = nowMs;
      }
      power = "laser";
      this.chargeLevel = Math.max(0, this.chargeLevel - dt * 1.6);
      this.wasCharging = false;
      this.wasSuperCharging = false;
      laser = {
        originX: primary.indexTip.x,
        originY: primary.indexTip.y,
        targetX: this.smoothedTarget.x,
        targetY: this.smoothedTarget.y,
      };
      label = "Rayo Láser";
      this.lastPowerMode = power;
      return {
        power,
        chargeLevel: this.chargeLevel,
        chargeCenter: null,
        aimTarget: { ...this.smoothedTarget },
        aimVelocity: { ...this.aimVelocity },
        hands,
        blasts,
        laser,
        label,
      };
    }

    // 2. Firing an already-charged orb (confirmed 2-frame fist OR sustained forward thrust)
    const confirmedFistSnap = this.fistFrames >= 2;
    if (
      this.wasCharging &&
      this.chargeLevel >= 0.28 &&
      cooldownReady &&
      this.framesTracked >= 5 &&
      (confirmedFistSnap || sustainedChargeThrust)
    ) {
      const isSuper = this.wasSuperCharging || handsClose;
      const blastPower = isSuper
        ? 1.35 + this.chargeLevel * 0.65
        : 0.78 + this.chargeLevel * 0.7;

      blasts.push({
        x: this.smoothedTarget.x,
        y: this.smoothedTarget.y,
        power: blastPower,
        kind: isSuper ? "super" : "orb",
      });

      this.lastFireTimeMs = nowMs;
      this.chargeLevel = 0;
      this.wasCharging = false;
      this.wasSuperCharging = false;
      this.scaleHistory = [];
      this.consecutiveGrowFrames = 0;
      power = "idle";
      label = isSuper ? "¡MEGA EXPLOSIÓN!" : "¡IMPACTO!";
      this.lastPowerMode = power;

      return {
        power,
        chargeLevel: 0,
        chargeCenter: null,
        aimTarget: { ...this.smoothedTarget },
        aimVelocity: { ...this.aimVelocity },
        hands,
        blasts,
        laser: null,
        label,
      };
    }

    // 3. Direct kinetic punch with confirmed closed fist + sustained forward surge
    if (
      primary.isFist &&
      this.fistFrames >= 2 &&
      !this.wasCharging &&
      cooldownReady &&
      sustainedPunchThrust
    ) {
      blasts.push({
        x: this.smoothedTarget.x,
        y: this.smoothedTarget.y,
        power: 1.0,
        kind: "punch",
      });
      this.lastFireTimeMs = nowMs;
      this.scaleHistory = [];
      this.consecutiveGrowFrames = 0;
      label = "¡PUÑO SÍSMICO!";
      this.lastPowerMode = "idle";

      return {
        power: "idle",
        chargeLevel: 0,
        chargeCenter: null,
        aimTarget: { ...this.smoothedTarget },
        aimVelocity: { ...this.aimVelocity },
        hands,
        blasts,
        laser: null,
        label,
      };
    }

    // 4. Charging with open palm (1 hand) or 2 hands together
    if (handsClose) {
      power = "supercharging";
      this.chargeLevel = Math.min(1, this.chargeLevel + dt * 1.45);
      chargeCenter = currentCenter;
      this.wasCharging = true;
      this.wasSuperCharging = true;
      label = `Super Carga ${Math.round(this.chargeLevel * 100)}%`;
    } else if (primary.isOpenPalm) {
      power = "charging";
      this.chargeLevel = Math.min(1, this.chargeLevel + dt * 1.1);
      chargeCenter = primary.palm;
      this.wasCharging = true;
      this.wasSuperCharging = false;
      label = `Cargando ${Math.round(this.chargeLevel * 100)}%`;
    } else {
      this.chargeLevel = Math.max(0, this.chargeLevel - dt * 1.5);
      if (this.chargeLevel < 0.1) {
        this.wasCharging = false;
        this.wasSuperCharging = false;
      }
      label = primary.isFist ? "Puño cerrado" : "Mano lista";
    }

    this.lastPowerMode = power;

    return {
      power,
      chargeLevel: this.chargeLevel,
      chargeCenter,
      aimTarget: { ...this.smoothedTarget },
      aimVelocity: { ...this.aimVelocity },
      hands,
      blasts,
      laser: null,
      label,
    };
  }
}

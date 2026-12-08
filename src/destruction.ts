import { extractLocalBoxAtPoint, inpaintBoxOnCanvas } from "./analyzer";
import { PhysicsWorld, type ShatterMode } from "./physics";
import type {
  DetectedBox,
  GestureFrameOutput,
  HandPose,
  Point2D,
  SceneMode,
  ToolMode,
} from "./types";

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
}

interface SmokeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  life: number;
  maxLife: number;
}

interface DebrisChunk {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  vr: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  life: number;
  maxLife: number;
  bounces: number;
}

interface GlassParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  vr: number;
  size: number;
  life: number;
  maxLife: number;
}

interface ShockwaveRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

const HAND_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class DestructionEngine {
  private width = 1280;
  private height = 720;

  private originalCaptureCanvas = document.createElement("canvas");
  private originalCaptureCtx = this.originalCaptureCanvas.getContext("2d")!;

  private cleanRoomCanvas = document.createElement("canvas");
  private cleanRoomCtx = this.cleanRoomCanvas.getContext("2d")!;

  private damageOverlayCanvas = document.createElement("canvas");
  private damageOverlayCtx = this.damageOverlayCanvas.getContext("2d")!;

  private glassCanvas = document.createElement("canvas");
  private glassCtx = this.glassCanvas.getContext("2d")!;

  private liveSnapshotCanvas = document.createElement("canvas");
  private liveSnapshotCtx = this.liveSnapshotCanvas.getContext("2d")!;

  private maskCanvas = document.createElement("canvas");
  private maskCtx = this.maskCanvas.getContext("2d")!;
  private maskImageData: ImageData | null = null;

  private personCanvas = document.createElement("canvas");
  private personCtx = this.personCanvas.getContext("2d")!;

  private physics = new PhysicsWorld();
  private detectedBoxes: DetectedBox[] = [];
  private adhocCount = 0;
  private detectedFloorY = 716;

  private sceneMode: SceneMode = "room";
  private hasCleanRoom = false;
  private hasDesktopImage = false;
  private hasPersonMask = false;
  private damagedAreaAccum = 0;

  private sparks: SparkParticle[] = [];
  private smoke: SmokeParticle[] = [];
  private chunks: DebrisChunk[] = [];
  private glassShards: GlassParticle[] = [];
  private shockwaves: ShockwaveRing[] = [];

  private shakeMagnitude = 0;
  private flashAlpha = 0;
  private hammerSwingTimer = 0;
  private lastHammerPos: Point2D = { x: 640, y: 360 };
  private lastLaserPt: Point2D | null = null;
  private laserBurnCooldown = 0;
  private laserExtractCooldown = 0;

  setSceneMode(mode: SceneMode): void {
    if (this.sceneMode === mode) return;
    this.sceneMode = mode;
    this.detectedBoxes = [];
    this.physics.clear();
    this.repairAll();
    this.hasCleanRoom = false;
    this.hasDesktopImage = false;
  }

  getSceneMode(): SceneMode {
    return this.sceneMode;
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    if (
      this.width === width &&
      this.height === height &&
      this.cleanRoomCanvas.width === width
    ) {
      return;
    }

    this.width = width;
    this.height = height;

    this.originalCaptureCanvas.width = width;
    this.originalCaptureCanvas.height = height;

    this.cleanRoomCanvas.width = width;
    this.cleanRoomCanvas.height = height;

    this.damageOverlayCanvas.width = width;
    this.damageOverlayCanvas.height = height;

    this.glassCanvas.width = width;
    this.glassCanvas.height = height;

    this.liveSnapshotCanvas.width = width;
    this.liveSnapshotCanvas.height = height;

    this.personCanvas.width = Math.max(320, Math.round(width * 0.75));
    this.personCanvas.height = Math.max(180, Math.round(height * 0.75));

    this.detectedFloorY = height - 4;
    this.physics.setBounds(width, this.detectedFloorY);
    this.detectedBoxes = [];
    this.physics.clear();

    this.hasCleanRoom = false;
    this.hasDesktopImage = false;
    this.damagedAreaAccum = 0;
  }

  getOriginalCaptureCanvas(): HTMLCanvasElement {
    return this.originalCaptureCanvas;
  }

  captureCleanRoom(video: HTMLVideoElement, mirror: boolean): void {
    this.drawVideoToContext(
      this.originalCaptureCtx,
      video,
      this.width,
      this.height,
      mirror
    );
    this.cleanRoomCtx.clearRect(0, 0, this.width, this.height);
    this.cleanRoomCtx.drawImage(this.originalCaptureCanvas, 0, 0);
    this.hasCleanRoom = true;
    this.hasDesktopImage = false;
    this.repairAll();
  }

  captureDesktopSource(source: CanvasImageSource): void {
    this.originalCaptureCtx.clearRect(0, 0, this.width, this.height);
    this.originalCaptureCtx.drawImage(source, 0, 0, this.width, this.height);
    this.cleanRoomCtx.clearRect(0, 0, this.width, this.height);
    this.cleanRoomCtx.drawImage(this.originalCaptureCanvas, 0, 0);
    this.hasCleanRoom = true;
    this.hasDesktopImage = true;
    this.repairAll();
  }

  setDetectedScene(boxes: DetectedBox[], floorY: number): void {
    this.detectedBoxes = boxes;
    this.adhocCount = 0;
    this.detectedFloorY = clamp(floorY, Math.round(this.height * 0.6), this.height - 2);
    this.physics.setBounds(this.width, this.detectedFloorY);
    this.physics.loadBoxes(boxes);
  }

  getDetectedWidgetsCount(): number {
    return this.detectedBoxes.length + this.adhocCount;
  }

  hasCapturedRoom(): boolean {
    return this.hasCleanRoom;
  }

  hasDesktopReady(): boolean {
    return this.hasDesktopImage;
  }

  repairAll(): void {
    if (this.hasCleanRoom) {
      this.cleanRoomCtx.clearRect(0, 0, this.width, this.height);
      this.cleanRoomCtx.drawImage(this.originalCaptureCanvas, 0, 0);
    }
    this.damageOverlayCtx.clearRect(0, 0, this.width, this.height);
    this.glassCtx.clearRect(0, 0, this.width, this.height);

    this.adhocCount = 0;
    this.physics.setBounds(this.width, this.detectedFloorY);
    this.physics.loadBoxes(this.detectedBoxes);

    this.sparks = [];
    this.smoke = [];
    this.chunks = [];
    this.glassShards = [];
    this.shockwaves = [];
    this.damagedAreaAccum = 0;
    this.shakeMagnitude = 0;
    this.flashAlpha = 0;
    this.hammerSwingTimer = 0;
    this.lastLaserPt = null;
    this.laserBurnCooldown = 0;
    this.laserExtractCooldown = 0;
  }

  triggerEarthquake(): number {
    const unpinned = this.physics.triggerEarthquake();
    for (const body of unpinned) {
      inpaintBoxOnCanvas(
        this.cleanRoomCtx,
        body.srcX,
        body.srcY,
        body.srcW,
        body.srcH
      );
      this.damagedAreaAccum += body.width * body.height * 0.4;
    }
    if (unpinned.length > 0) {
      this.shakeMagnitude = Math.min(22, this.shakeMagnitude + 15);
    }
    return unpinned.length;
  }

  getDamagePercent(): number {
    const totalArea = Math.max(1, this.width * this.height);
    return Math.min(100, Math.round((this.damagedAreaAccum / (totalArea * 0.35)) * 100));
  }

  updatePersonMask(
    confidenceArray: Float32Array,
    maskWidth: number,
    maskHeight: number
  ): void {
    if (maskWidth <= 0 || maskHeight <= 0) return;

    if (
      this.maskCanvas.width !== maskWidth ||
      this.maskCanvas.height !== maskHeight ||
      !this.maskImageData
    ) {
      this.maskCanvas.width = maskWidth;
      this.maskCanvas.height = maskHeight;
      this.maskImageData = this.maskCtx.createImageData(maskWidth, maskHeight);
    }

    const data = this.maskImageData.data;
    const len = Math.min(confidenceArray.length, maskWidth * maskHeight);
    for (let i = 0; i < len; i++) {
      const c = confidenceArray[i];
      const norm = clamp((c - 0.24) / 0.38, 0, 1);
      const smooth = norm * norm * (3 - 2 * norm);
      const offset = i * 4;
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      data[offset + 3] = Math.round(smooth * 255);
    }

    this.maskCtx.putImageData(this.maskImageData, 0, 0);
    this.hasPersonMask = true;
  }

  clearPersonMask(): void {
    this.hasPersonMask = false;
  }

  triggerBlast(
    x: number,
    y: number,
    power: number,
    kind: "orb" | "super" | "punch" | "hammer" | "manual",
    video: HTMLVideoElement,
    mirror: boolean
  ): { shatteredWidgets: number; detachedWidgets: number } {
    const cx = clamp(x, 20, this.width - 20);
    const cy = clamp(y, 20, this.height - 20);
    const radius = clamp(36 * power, 26, 118);

    if (kind === "hammer") {
      this.hammerSwingTimer = 0.24;
      this.lastHammerPos = { x: cx, y: cy };
      this.carveTemperedGlass(cx, cy, radius * 1.15);
      this.spawnGlassShards(cx, cy, power);

      const res = this.applyPhysicsAndAutoExtract(
        cx,
        cy,
        radius * 1.45,
        power,
        "multi"
      );

      this.shockwaves.push({
        x: cx,
        y: cy,
        radius: 10,
        maxRadius: radius * 1.85,
        life: 0,
        maxLife: 0.28,
        color: "#e0f2fe",
      });

      this.damagedAreaAccum +=
        Math.PI * radius * radius * 0.55 + res.shatteredCount * 2200;
      this.shakeMagnitude = Math.min(24, this.shakeMagnitude + 10 * power);
      this.flashAlpha = Math.min(0.28, 0.14 * power);

      return {
        shatteredWidgets: res.shatteredCount,
        detachedWidgets: res.unpinnedCount,
      };
    }

    // Standard powers / explosions
    const shatterMode: ShatterMode = kind === "super" ? "multi" : "second-hit";
    if (!this.hasCleanRoom) {
      if (this.sceneMode === "desktop") {
        this.drawDesktopPlaceholder(this.liveSnapshotCtx, this.width, this.height);
      } else {
        this.drawVideoToContext(
          this.liveSnapshotCtx,
          video,
          this.width,
          this.height,
          mirror
        );
      }
    }

    const chunkCount = Math.round(clamp(12 * power, 10, 26));
    for (let i = 0; i < chunkCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = Math.random() * radius * 0.75;
      const sw = 10 + Math.random() * 18;
      const sh = 10 + Math.random() * 18;
      const sx = clamp(cx + Math.cos(angle) * dist - sw * 0.5, 0, this.width - sw);
      const sy = clamp(cy + Math.sin(angle) * dist - sh * 0.5, 0, this.height - sh);
      const speed = (180 + Math.random() * 440) * Math.min(1.4, power);

      this.chunks.push({
        x: sx + sw * 0.5,
        y: sy + sh * 0.5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 180,
        angle: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 14,
        sx,
        sy,
        sw,
        sh,
        life: 0,
        maxLife: 1.4 + Math.random() * 0.9,
        bounces: 0,
      });
    }

    this.carveCrater(cx, cy, radius, kind === "super");
    const res = this.applyPhysicsAndAutoExtract(
      cx,
      cy,
      radius * 1.45,
      power,
      shatterMode
    );

    this.damagedAreaAccum += Math.PI * radius * radius * 0.85;

    const sparkCount = Math.round(clamp(28 * power, 20, 65));
    const palette =
      kind === "super"
        ? ["#38bdf8", "#a855f7", "#fde047", "#ffffff"]
        : ["#ff7a18", "#facc15", "#ff455e", "#ffffff"];

    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (140 + Math.random() * 520) * Math.min(1.35, power);
      this.sparks.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 80,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.55,
        size: 2 + Math.random() * 4,
        color: palette[i % palette.length],
        gravity: 620,
      });
    }

    const smokeCount = Math.round(clamp(7 * power, 6, 16));
    for (let i = 0; i < smokeCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius * 0.5;
      this.smoke.push({
        x: cx + Math.cos(a) * r,
        y: cy + Math.sin(a) * r,
        vx: (Math.random() - 0.5) * 38,
        vy: -32 - Math.random() * 64,
        radius: 14 + Math.random() * 24 * power,
        life: 0,
        maxLife: 1.1 + Math.random() * 0.9,
      });
    }

    this.shockwaves.push({
      x: cx,
      y: cy,
      radius: radius * 0.3,
      maxRadius: radius * 2.6,
      life: 0,
      maxLife: 0.38,
      color: kind === "super" ? "#38bdf8" : "#ff9b3d",
    });

    this.shakeMagnitude = Math.min(26, this.shakeMagnitude + 11 * power);
    this.flashAlpha = Math.min(0.45, 0.22 * power);

    return {
      shatteredWidgets: res.shatteredCount,
      detachedWidgets: res.unpinnedCount,
    };
  }

  private applyPhysicsAndAutoExtract(
    cx: number,
    cy: number,
    radius: number,
    power: number,
    shatterMode: ShatterMode = "second-hit"
  ): { unpinnedCount: number; shatteredCount: number } {
    const impact = this.physics.applyImpact(cx, cy, radius, power, {
      shatterMode,
    });

    for (const body of impact.unpinned) {
      if (this.hasCleanRoom) {
        inpaintBoxOnCanvas(
          this.cleanRoomCtx,
          body.srcX,
          body.srcY,
          body.srcW,
          body.srcH
        );
      }
    }

    let unpinnedCount = impact.unpinned.length;
    let shatteredCount = impact.shatteredCount;

    // On-demand local detection right under the strike if nothing pre-detected existed there
    if (this.hasCleanRoom && impact.hitCount === 0 && cy < this.detectedFloorY - 8) {
      const localBox = extractLocalBoxAtPoint(this.cleanRoomCanvas, cx, cy, true);
      if (localBox && localBox.y + localBox.h * 0.5 < this.detectedFloorY) {
        const spawned = this.physics.spawnAndDropBox(localBox, cx, cy, power);
        inpaintBoxOnCanvas(
          this.cleanRoomCtx,
          localBox.x,
          localBox.y,
          localBox.w,
          localBox.h
        );
        this.adhocCount += 1;
        unpinnedCount += 1;
        if (shatterMode === "multi") {
          this.physics.shatterBody(spawned.id, cx, cy, power, "multi");
          shatteredCount += 1;
        }
      }
    }

    return {
      unpinnedCount,
      shatteredCount,
    };
  }

  applyLaserBurn(
    targetX: number,
    targetY: number,
    dtSec: number,
    nowMs = performance.now()
  ): void {
    const x = clamp(targetX, 12, this.width - 12);
    const y = clamp(targetY, 12, this.height - 12);
    const ctx = this.damageOverlayCtx;

    let cutDx = 0;
    let cutDy = 0;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (
      this.lastLaserPt &&
      Math.hypot(x - this.lastLaserPt.x, y - this.lastLaserPt.y) < 160
    ) {
      cutDx = x - this.lastLaserPt.x;
      cutDy = y - this.lastLaserPt.y;

      ctx.strokeStyle = "rgba(18, 12, 10, 0.65)";
      ctx.lineWidth = 20;
      ctx.beginPath();
      ctx.moveTo(this.lastLaserPt.x, this.lastLaserPt.y);
      ctx.lineTo(x, y);
      ctx.stroke();

      ctx.strokeStyle = "rgba(255, 110, 32, 0.35)";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(this.lastLaserPt.x, this.lastLaserPt.y);
      ctx.lineTo(x, y);
      ctx.stroke();

      if (this.sceneMode === "desktop" && Math.random() < 0.55) {
        const glitchColors = ["#00f0ff", "#ff007f", "#39ff14", "#05060b"];
        ctx.fillStyle = glitchColors[Math.floor(Math.random() * glitchColors.length)];
        const gw = 4 + Math.random() * 22;
        const gh = 1 + Math.random() * 3;
        ctx.fillRect(x - gw * 0.5, y + (Math.random() - 0.5) * 14, gw, gh);
      }
    } else {
      const grad = ctx.createRadialGradient(x, y, 2, x, y, 14);
      grad.addColorStop(0, "rgba(12, 8, 6, 0.85)");
      grad.addColorStop(1, "rgba(12, 8, 6, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    this.laserBurnCooldown -= dtSec;
    this.laserExtractCooldown -= dtSec;
    if (this.laserBurnCooldown <= 0) {
      this.laserBurnCooldown = 0.04;
      this.damagedAreaAccum += 95;

      // Laser cutting across a pinned or dynamic widget/object cleanly slices it in 2
      const slice = this.physics.applyLaserSlice(x, y, cutDx, cutDy, nowMs, 20);
      for (const body of slice.unpinned) {
        if (this.hasCleanRoom) {
          inpaintBoxOnCanvas(
            this.cleanRoomCtx,
            body.srcX,
            body.srcY,
            body.srcW,
            body.srcH
          );
        }
      }

      let totalSlices = slice.slicedCount;

      if (
        this.hasCleanRoom &&
        slice.hitCount === 0 &&
        this.laserExtractCooldown <= 0 &&
        y < this.detectedFloorY - 8
      ) {
        this.laserExtractCooldown = 0.11;
        const localBox = extractLocalBoxAtPoint(this.cleanRoomCanvas, x, y, false);
        if (localBox && localBox.y + localBox.h * 0.5 < this.detectedFloorY) {
          const spawned = this.physics.spawnAndDropBox(localBox, x, y, 0.75);
          inpaintBoxOnCanvas(
            this.cleanRoomCtx,
            localBox.x,
            localBox.y,
            localBox.w,
            localBox.h
          );
          this.adhocCount += 1;
          if (this.physics.splitBodyInTwo(spawned, cutDx, cutDy, nowMs).length > 0) {
            totalSlices += 1;
          }
        }
      }

      if (totalSlices > 0) {
        this.damagedAreaAccum += totalSlices * 1400;
        this.shakeMagnitude = Math.min(18, this.shakeMagnitude + 4.5);
      }

      const sparkCount = totalSlices > 0 ? 7 : 3;
      for (let i = 0; i < sparkCount; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = (totalSlices > 0 ? 150 : 90) + Math.random() * 240;
        this.sparks.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd - 65,
          life: 0,
          maxLife: 0.28 + Math.random() * 0.28,
          size: totalSlices > 0 ? 2.5 + Math.random() * 3 : 2 + Math.random() * 2.5,
          color: i % 2 === 0 ? "#ffffff" : "#ff8c24",
          gravity: 520,
        });
      }
    }

    this.lastLaserPt = { x, y };
    this.shakeMagnitude = Math.max(this.shakeMagnitude, 2.2);
  }

  clearLaserTrail(): void {
    this.lastLaserPt = null;
  }

  renderFrame(
    mainCtx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    mirror: boolean,
    gesture: GestureFrameOutput,
    options: {
      occlusionEnabled: boolean;
      showSkeleton: boolean;
      toolMode: ToolMode;
    },
    dtSec: number,
    nowMs: number
  ): void {
    const dt = clamp(dtSec, 0.001, 0.06);

    if (gesture.aimTarget && gesture.hands.length > 0) {
      this.lastHammerPos = { ...gesture.aimTarget };
      this.physics.setPointerCollider(
        gesture.aimTarget.x,
        gesture.aimTarget.y,
        gesture.aimVelocity.x,
        gesture.aimVelocity.y,
        options.toolMode === "hammer" ? 34 : 24,
        true
      );
    } else {
      this.physics.setPointerCollider(0, 0, 0, 0, 0, false);
    }

    this.physics.step(dt);
    this.stepParticles(dt);

    const w = this.width;
    const h = this.height;

    const shakeX = (Math.random() - 0.5) * 2 * this.shakeMagnitude;
    const shakeY = (Math.random() - 0.5) * 2 * this.shakeMagnitude;

    mainCtx.save();
    mainCtx.clearRect(0, 0, w, h);
    mainCtx.translate(shakeX, shakeY);

    // 1. Base Layer: Desktop replica / captured clean room / live video
    if (this.sceneMode === "desktop") {
      if (this.hasDesktopImage) {
        mainCtx.drawImage(this.cleanRoomCanvas, 0, 0, w, h);
      } else {
        this.drawDesktopPlaceholder(mainCtx, w, h);
      }
    } else if (this.hasCleanRoom) {
      mainCtx.drawImage(this.cleanRoomCanvas, 0, 0, w, h);
    } else {
      this.drawVideoToContext(mainCtx, video, w, h, mirror);
    }

    // 2. Persistent Burn / Crater Overlay
    mainCtx.drawImage(this.damageOverlayCanvas, 0, 0, w, h);

    // 3. Dynamic Falling & Shattered Rigid Bodies (Apps / Web Cards / Room Objects)
    const textureSource = this.hasCleanRoom
      ? this.originalCaptureCanvas
      : this.liveSnapshotCanvas;
    for (const body of this.physics.getDynamicBodies()) {
      mainCtx.save();
      mainCtx.translate(body.x, body.y);
      mainCtx.rotate(body.angle);
      mainCtx.shadowColor = "rgba(0, 0, 0, 0.55)";
      mainCtx.shadowBlur = 10;
      mainCtx.shadowOffsetY = 4;
      mainCtx.drawImage(
        textureSource,
        body.srcX,
        body.srcY,
        body.srcW,
        body.srcH,
        -body.width * 0.5,
        -body.height * 0.5,
        body.width,
        body.height
      );
      mainCtx.shadowColor = "transparent";

      const hw = body.width * 0.5;
      const hh = body.height * 0.5;

      // Cracks on bruised widgets/halves before they break into shards
      if (body.kind !== "shard" && body.hits >= 1) {
        mainCtx.strokeStyle =
          body.hits >= 2 ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.36)";
        mainCtx.lineWidth = 1.1;
        mainCtx.beginPath();
        mainCtx.moveTo(-hw * 0.45, -hh * 0.5);
        mainCtx.lineTo(hw * 0.08, -hh * 0.05);
        mainCtx.lineTo(hw * 0.52, hh * 0.42);
        mainCtx.moveTo(hw * 0.08, -hh * 0.05);
        mainCtx.lineTo(-hw * 0.38, hh * 0.48);
        mainCtx.stroke();
      }

      mainCtx.strokeStyle =
        body.kind === "shard"
          ? "rgba(255,255,255,0.45)"
          : body.kind === "half"
            ? "rgba(251, 146, 60, 0.52)"
            : "rgba(56,189,248,0.35)";
      mainCtx.lineWidth = body.kind === "shard" ? 1.2 : 1;
      mainCtx.strokeRect(-hw, -hh, body.width, body.height);

      // Molten glowing seam along the laser cut edge while hot
      if (body.moltenHeat > 0.02 && body.cutEdge) {
        const alpha = clamp(body.moltenHeat, 0, 1);
        mainCtx.save();
        mainCtx.lineCap = "round";
        let x1 = -hw;
        let y1 = -hh;
        let x2 = hw;
        let y2 = -hh;
        if (body.cutEdge === "bottom") {
          y1 = hh;
          y2 = hh;
        } else if (body.cutEdge === "left") {
          x1 = -hw;
          y1 = -hh;
          x2 = -hw;
          y2 = hh;
        } else if (body.cutEdge === "right") {
          x1 = hw;
          y1 = -hh;
          x2 = hw;
          y2 = hh;
        }
        mainCtx.shadowColor = `rgba(255, 92, 0, ${0.95 * alpha})`;
        mainCtx.shadowBlur = 14 * alpha;
        mainCtx.strokeStyle = `rgba(255, 118, 28, ${0.92 * alpha})`;
        mainCtx.lineWidth = 5;
        mainCtx.beginPath();
        mainCtx.moveTo(x1, y1);
        mainCtx.lineTo(x2, y2);
        mainCtx.stroke();

        mainCtx.strokeStyle = `rgba(255, 245, 200, ${0.95 * alpha})`;
        mainCtx.lineWidth = 2;
        mainCtx.beginPath();
        mainCtx.moveTo(x1, y1);
        mainCtx.lineTo(x2, y2);
        mainCtx.stroke();
        mainCtx.restore();
      }

      mainCtx.restore();
    }

    // 4. Hover highlight on pinned widget/object under aim
    if (this.hasCleanRoom && gesture.aimTarget && gesture.hands.length > 0) {
      const hovered = this.physics.findHoveredPinnedBody(
        gesture.aimTarget.x,
        gesture.aimTarget.y
      );
      if (hovered) {
        mainCtx.save();
        mainCtx.strokeStyle =
          options.toolMode === "hammer"
            ? "rgba(224, 242, 254, 0.9)"
            : "rgba(56, 189, 248, 0.85)";
        mainCtx.lineWidth = 2;
        mainCtx.setLineDash([6, 4]);
        mainCtx.strokeRect(
          hovered.x - hovered.width * 0.5,
          hovered.y - hovered.height * 0.5,
          hovered.width,
          hovered.height
        );
        if (hovered.label) {
          mainCtx.setLineDash([]);
          mainCtx.fillStyle = "rgba(15, 23, 42, 0.86)";
          const labelW = mainCtx.measureText(hovered.label).width + 14;
          const lx = hovered.x - hovered.width * 0.5;
          const ly = Math.max(20, hovered.y - hovered.height * 0.5 - 22);
          mainCtx.fillRect(lx, ly, labelW, 18);
          mainCtx.fillStyle = "#e0f2fe";
          mainCtx.font = "600 11px Inter, system-ui, sans-serif";
          mainCtx.fillText(hovered.label, lx + 7, ly + 13);
        }
        mainCtx.restore();
      }
    }

    // 5. Tempered Glass Fracture Layer
    mainCtx.drawImage(this.glassCanvas, 0, 0, w, h);

    // 6. Foreground Person Layer (only in Room mode)
    if (this.sceneMode === "room" && this.hasCleanRoom) {
      if (options.occlusionEnabled && this.hasPersonMask) {
        this.compositeSegmentedPerson(video, mirror);
        mainCtx.drawImage(this.personCanvas, 0, 0, w, h);
      } else {
        mainCtx.save();
        mainCtx.globalAlpha = 0.72;
        this.drawVideoToContext(mainCtx, video, w, h, mirror);
        mainCtx.restore();
      }
    }

    // 7. Falling Glass Shards & Torn Pixel Chunks
    for (const g of this.glassShards) {
      const alpha = clamp(1 - g.life / g.maxLife, 0, 1);
      mainCtx.save();
      mainCtx.globalAlpha = alpha * 0.82;
      mainCtx.translate(g.x, g.y);
      mainCtx.rotate(g.angle);
      mainCtx.fillStyle = "rgba(210, 240, 255, 0.42)";
      mainCtx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      mainCtx.lineWidth = 1;
      mainCtx.beginPath();
      mainCtx.moveTo(-g.size * 0.5, g.size * 0.4);
      mainCtx.lineTo(0, -g.size * 0.6);
      mainCtx.lineTo(g.size * 0.55, g.size * 0.35);
      mainCtx.closePath();
      mainCtx.fill();
      mainCtx.stroke();
      mainCtx.restore();
    }

    const chunkSource = this.hasCleanRoom
      ? this.originalCaptureCanvas
      : this.liveSnapshotCanvas;
    for (const c of this.chunks) {
      const alpha = clamp(
        1 - Math.max(0, (c.life - c.maxLife * 0.65) / (c.maxLife * 0.35)),
        0,
        1
      );
      mainCtx.save();
      mainCtx.globalAlpha = alpha;
      mainCtx.translate(c.x, c.y);
      mainCtx.rotate(c.angle);
      mainCtx.drawImage(
        chunkSource,
        c.sx,
        c.sy,
        c.sw,
        c.sh,
        -c.sw * 0.5,
        -c.sh * 0.5,
        c.sw,
        c.sh
      );
      mainCtx.strokeStyle = "rgba(0,0,0,0.45)";
      mainCtx.lineWidth = 1;
      mainCtx.strokeRect(-c.sw * 0.5, -c.sh * 0.5, c.sw, c.sh);
      mainCtx.restore();
    }

    // 8. Smoke puffs
    for (const s of this.smoke) {
      const t = s.life / s.maxLife;
      const alpha = (1 - t) * 0.42;
      mainCtx.fillStyle = `rgba(38, 38, 46, ${alpha.toFixed(3)})`;
      mainCtx.beginPath();
      mainCtx.arc(s.x, s.y, s.radius * (0.7 + t * 0.7), 0, Math.PI * 2);
      mainCtx.fill();
    }

    // 9. Additive Energy VFX
    mainCtx.save();
    mainCtx.globalCompositeOperation = "lighter";

    for (const ring of this.shockwaves) {
      const t = ring.life / ring.maxLife;
      mainCtx.strokeStyle = ring.color;
      mainCtx.globalAlpha = (1 - t) * 0.85;
      mainCtx.lineWidth = 6 * (1 - t) + 1.5;
      mainCtx.beginPath();
      mainCtx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
      mainCtx.stroke();
    }

    if (
      (gesture.power === "charging" || gesture.power === "supercharging") &&
      gesture.chargeCenter
    ) {
      this.drawChargingOrb(
        mainCtx,
        gesture.chargeCenter,
        gesture.chargeLevel,
        gesture.power === "supercharging",
        nowMs
      );
    }

    if (gesture.laser) {
      this.drawLaserBeam(
        mainCtx,
        gesture.laser.originX,
        gesture.laser.originY,
        gesture.laser.targetX,
        gesture.laser.targetY,
        nowMs
      );
    }

    for (const p of this.sparks) {
      const alpha = 1 - p.life / p.maxLife;
      mainCtx.globalAlpha = clamp(alpha, 0, 1);
      mainCtx.fillStyle = p.color;
      mainCtx.beginPath();
      mainCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      mainCtx.fill();
    }

    mainCtx.restore();

    // 10. Optional Hand Skeleton + Aim Reticle / Hammer Tool
    if (options.showSkeleton) {
      this.drawHandsOverlay(
        mainCtx,
        gesture.hands,
        options.toolMode === "powers" ? gesture.aimTarget : null,
        gesture.power,
        gesture.chargeLevel
      );
    } else if (
      options.toolMode === "powers" &&
      gesture.aimTarget &&
      gesture.hands.length > 0
    ) {
      this.drawReticle(
        mainCtx,
        gesture.aimTarget,
        gesture.power === "supercharging",
        gesture.chargeLevel
      );
    }

    if (options.toolMode === "hammer") {
      const hPos = gesture.aimTarget ?? this.lastHammerPos;
      this.drawHammer(mainCtx, hPos, gesture.aimVelocity.x);
    }

    // 11. Impact white flash
    if (this.flashAlpha > 0.005) {
      mainCtx.fillStyle = `rgba(255, 244, 224, ${this.flashAlpha.toFixed(3)})`;
      mainCtx.fillRect(-30, -30, w + 60, h + 60);
    }

    mainCtx.restore();
  }

  private stepParticles(dt: number): void {
    this.shakeMagnitude = Math.max(0, this.shakeMagnitude * Math.exp(-9 * dt));
    if (this.shakeMagnitude < 0.2) this.shakeMagnitude = 0;

    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.9);
    this.hammerSwingTimer = Math.max(0, this.hammerSwingTimer - dt);

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.sparks.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const s = this.smoke[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.smoke.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }

    const floorY = this.detectedFloorY;
    for (let i = this.glassShards.length - 1; i >= 0; i--) {
      const g = this.glassShards[i];
      g.life += dt;
      if (g.life >= g.maxLife) {
        this.glassShards.splice(i, 1);
        continue;
      }
      g.vy += 1100 * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      g.angle += g.vr * dt;
      if (g.y >= floorY) {
        g.y = floorY;
        g.vy = -Math.abs(g.vy) * 0.35;
        g.vx *= 0.72;
        g.vr *= 0.6;
      }
    }

    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      c.life += dt;
      if (c.life >= c.maxLife) {
        this.chunks.splice(i, 1);
        continue;
      }
      c.vy += 980 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.angle += c.vr * dt;

      if (c.y >= floorY) {
        c.y = floorY;
        c.vy = -Math.abs(c.vy) * 0.42;
        c.vx *= 0.72;
        c.vr *= 0.65;
        c.bounces += 1;
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const r = this.shockwaves[i];
      r.life += dt;
      if (r.life >= r.maxLife) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = r.life / r.maxLife;
      const easeOut = 1 - Math.pow(1 - t, 3);
      r.radius = r.maxRadius * easeOut;
    }
  }

  private carveTemperedGlass(cx: number, cy: number, radius: number): void {
    const ctx = this.glassCtx;
    ctx.save();

    // 1. Refracted glass triangular facets sampled from background
    const sourceCanvas = this.hasCleanRoom
      ? this.originalCaptureCanvas
      : this.liveSnapshotCanvas;
    if (this.hasCleanRoom) {
      const facets = 7;
      for (let i = 0; i < facets; i++) {
        const a0 = (i / facets) * Math.PI * 2 + Math.random() * 0.3;
        const a1 = a0 + 0.55 + Math.random() * 0.35;
        const rInner = radius * (0.1 + Math.random() * 0.25);
        const rOuter = radius * (0.75 + Math.random() * 0.55);

        const p1 = { x: cx + Math.cos(a0) * rInner, y: cy + Math.sin(a0) * rInner };
        const p2 = { x: cx + Math.cos(a0) * rOuter, y: cy + Math.sin(a0) * rOuter };
        const p3 = { x: cx + Math.cos(a1) * rOuter, y: cy + Math.sin(a1) * rOuter };

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p3.x, p3.y);
        ctx.closePath();
        ctx.clip();

        // Slight refraction shift + tint inside broken glass facet
        const shiftX = (Math.random() - 0.5) * 8;
        const shiftY = (Math.random() - 0.5) * 8;
        ctx.globalAlpha = 0.85;
        ctx.drawImage(sourceCanvas, shiftX, shiftY);
        ctx.fillStyle = "rgba(186, 230, 253, 0.12)";
        ctx.fillRect(cx - rOuter, cy - rOuter, rOuter * 2, rOuter * 2);
        ctx.restore();
      }
    }

    // 2. Impact crushed white center
    const coreGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius * 0.45);
    coreGrad.addColorStop(0, "rgba(255, 255, 255, 0.92)");
    coreGrad.addColorStop(0.35, "rgba(186, 230, 253, 0.55)");
    coreGrad.addColorStop(1, "rgba(186, 230, 253, 0)");
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.45, 0, Math.PI * 2);
    ctx.fill();

    // 3. Concentric shattered glass rings
    const rings = [radius * 0.38, radius * 0.72, radius * 1.15];
    for (let rIdx = 0; rIdx < rings.length; rIdx++) {
      const rr = rings[rIdx];
      const segs = 14 + rIdx * 4;
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const jr = rr * (0.86 + Math.sin(i * 3.7 + rIdx) * 0.14);
        const px = cx + Math.cos(a) * jr;
        const py = cy + Math.sin(a) * jr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = "rgba(8, 12, 22, 0.65)";
      ctx.lineWidth = 2.1;
      ctx.stroke();

      ctx.strokeStyle = "rgba(235, 248, 255, 0.82)";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // 4. Radial crystalline spiderweb cracks
    const rays = 14;
    for (let i = 0; i < rays; i++) {
      let angle = (i / rays) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
      let px = cx;
      let py = cy;
      const steps = 4 + Math.floor(Math.random() * 4);
      const totalLen = radius * (1.1 + Math.random() * 1.6);
      const stepLen = totalLen / steps;

      const pts: Point2D[] = [{ x: px, y: py }];
      for (let s = 0; s < steps; s++) {
        angle += (Math.random() - 0.5) * 0.42;
        px += Math.cos(angle) * stepLen;
        py += Math.sin(angle) * stepLen;
        pts.push({ x: px, y: py });
      }

      ctx.strokeStyle = "rgba(10, 14, 24, 0.65)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x + 1, pts[0].y + 1);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x + 1, pts[k].y + 1);
      ctx.stroke();

      ctx.strokeStyle = "rgba(240, 249, 255, 0.9)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.stroke();
    }

    ctx.restore();
  }

  private spawnGlassShards(cx: number, cy: number, power: number): void {
    const count = Math.round(clamp(16 * power, 12, 32));
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = (120 + Math.random() * 340) * Math.min(1.4, power);
      this.glassShards.push({
        x: cx + (Math.random() - 0.5) * 26,
        y: cy + (Math.random() - 0.5) * 26,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 170,
        angle: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 16,
        size: 7 + Math.random() * 13,
        life: 0,
        maxLife: 1.2 + Math.random() * 0.7,
      });
    }
  }

  private drawHammer(
    ctx: CanvasRenderingContext2D,
    pos: Point2D,
    vx: number
  ): void {
    const swingProgress = this.hammerSwingTimer / 0.24;
    // Resting tilt follows horizontal movement; striking swings down aggressively
    const swingAngle =
      swingProgress > 0
        ? Math.sin(swingProgress * Math.PI) * -1.15 + 0.32
        : clamp(vx * 0.0005, -0.35, 0.35) - 0.38;

    ctx.save();
    ctx.translate(pos.x, pos.y);

    // Subtle ground/glass aim ring under hammer head
    ctx.strokeStyle = "rgba(224, 242, 254, 0.75)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.stroke();

    if (swingProgress > 0.35) {
      // Motion arc trail during strike
      ctx.strokeStyle = "rgba(224, 242, 254, 0.48)";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(16, 22, 46, -Math.PI * 0.85, -Math.PI * 0.25);
      ctx.stroke();
    }

    ctx.rotate(swingAngle);

    // Wooden/carbon handle extending down-right from hammer head
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 5;

    ctx.fillStyle = "#9a5b25";
    ctx.strokeStyle = "#451a03";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-6, 4, 12, 74, 5);
    ctx.fill();
    ctx.stroke();

    // Grip rubber
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.roundRect(-7, 46, 14, 30, 4);
    ctx.fill();

    // Heavy steel hammer head centered near (0, 0)
    const headGrad = ctx.createLinearGradient(-28, -22, 28, 10);
    headGrad.addColorStop(0, "#e2e8f0");
    headGrad.addColorStop(0.5, "#94a3b8");
    headGrad.addColorStop(1, "#475569");
    ctx.fillStyle = headGrad;
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-29, -22, 58, 28, 6);
    ctx.fill();
    ctx.stroke();

    // Specular edge highlight
    ctx.strokeStyle = "rgba(255, 255, 255, 0.65)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-24, -18);
    ctx.lineTo(24, -18);
    ctx.stroke();

    ctx.restore();
  }

  private carveCrater(
    cx: number,
    cy: number,
    radius: number,
    isSuper: boolean
  ): void {
    const ctx = this.damageOverlayCtx;
    ctx.save();

    const sootRadius = radius * 1.85;
    const sootGrad = ctx.createRadialGradient(
      cx,
      cy,
      radius * 0.3,
      cx,
      cy,
      sootRadius
    );
    sootGrad.addColorStop(0, "rgba(10, 8, 8, 0.92)");
    sootGrad.addColorStop(
      0.55,
      isSuper ? "rgba(25, 22, 42, 0.65)" : "rgba(28, 18, 12, 0.62)"
    );
    sootGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = sootGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, sootRadius, 0, Math.PI * 2);
    ctx.fill();

    const points = 15;
    const poly: Point2D[] = [];
    for (let i = 0; i < points; i++) {
      const a = (i / points) * Math.PI * 2;
      const jitter = 0.68 + Math.random() * 0.45;
      poly.push({
        x: cx + Math.cos(a) * radius * jitter,
        y: cy + Math.sin(a) * radius * jitter,
      });
    }

    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(poly[i].x, poly[i].y);
    }
    ctx.closePath();

    const holeGrad = ctx.createRadialGradient(
      cx - radius * 0.12,
      cy - radius * 0.12,
      radius * 0.1,
      cx,
      cy,
      radius
    );
    holeGrad.addColorStop(0, "#05060a");
    holeGrad.addColorStop(0.68, "#151214");
    holeGrad.addColorStop(1, "#2a201b");
    ctx.fillStyle = holeGrad;
    ctx.fill();

    ctx.strokeStyle = isSuper
      ? "rgba(125, 211, 252, 0.45)"
      : "rgba(255, 190, 130, 0.32)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 4; i++) {
      const p1 = poly[Math.floor(Math.random() * poly.length)];
      const p2 = poly[Math.floor(Math.random() * poly.length)];
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(
        cx + (Math.random() - 0.5) * radius * 0.35,
        cy + (Math.random() - 0.5) * radius * 0.35
      );
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }

    const crackCount = isSuper ? 13 : 9;
    for (let i = 0; i < crackCount; i++) {
      let angle = (i / crackCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      let px = cx + Math.cos(angle) * radius * 0.78;
      let py = cy + Math.sin(angle) * radius * 0.78;
      const segments = 4 + Math.floor(Math.random() * 4);
      const stepLen = (radius * (1.2 + Math.random() * 1.4)) / segments;

      const pts: Point2D[] = [{ x: px, y: py }];
      for (let s = 0; s < segments; s++) {
        angle += (Math.random() - 0.5) * 0.65;
        px += Math.cos(angle) * stepLen;
        py += Math.sin(angle) * stepLen;
        pts.push({ x: px, y: py });
      }

      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x + 1, pts[0].y + 1);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x + 1, pts[k].y + 1);
      ctx.stroke();

      ctx.strokeStyle = "rgba(8, 8, 12, 0.9)";
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.stroke();

      if (this.sceneMode === "desktop") {
        ctx.strokeStyle = "rgba(224, 244, 255, 0.55)";
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(pts[0].x - 0.8, pts[0].y - 0.8);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x - 0.8, pts[k].y - 0.8);
        ctx.stroke();
      }
    }

    if (this.sceneMode === "desktop") {
      ctx.strokeStyle = "rgba(215, 240, 255, 0.34)";
      ctx.lineWidth = 1;
      for (let ring = 1; ring <= 2; ring++) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * (0.95 + ring * 0.45), 0, Math.PI * 2);
        ctx.stroke();
      }

      const glitchPalette = ["#00f0ff", "#ff007f", "#39ff14", "#06070c"];
      const streakCount = isSuper ? 18 : 11;
      for (let i = 0; i < streakCount; i++) {
        ctx.fillStyle = glitchPalette[i % glitchPalette.length];
        if (i % 2 === 0) {
          const sx = cx + (Math.random() - 0.5) * radius * 1.3;
          const sy = cy - radius * (0.8 + Math.random() * 1.9);
          const sh = radius * (1.5 + Math.random() * 2.5);
          ctx.fillRect(sx, sy, 1 + Math.random() * 2.5, sh);
        } else {
          const sx = cx - radius * (0.9 + Math.random() * 1.9);
          const sy = cy + (Math.random() - 0.5) * radius * 1.3;
          const sw = radius * (1.4 + Math.random() * 2.6);
          ctx.fillRect(sx, sy, sw, 1 + Math.random() * 2.5);
        }
      }
    }

    ctx.restore();
  }

  private drawDesktopPlaceholder(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number
  ): void {
    ctx.save();
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "#0b1120");
    grad.addColorStop(1, "#131c31");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(56, 189, 248, 0.08)";
    ctx.lineWidth = 1;
    const step = 48;
    for (let x = 0; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawChargingOrb(
    ctx: CanvasRenderingContext2D,
    center: Point2D,
    chargeLevel: number,
    isSuper: boolean,
    nowMs: number
  ): void {
    const pulse = 1 + Math.sin(nowMs * 0.025) * 0.12;
    const baseRadius = (isSuper ? 56 : 36) * (0.35 + chargeLevel * 0.85) * pulse;
    const primary = isSuper ? "56, 189, 248" : "255, 132, 32";
    const secondary = isSuper ? "168, 85, 247" : "255, 59, 92";

    const grad = ctx.createRadialGradient(
      center.x,
      center.y,
      baseRadius * 0.1,
      center.x,
      center.y,
      baseRadius * 2.1
    );
    grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.28, `rgba(${primary}, 0.85)`);
    grad.addColorStop(0.65, `rgba(${secondary}, 0.35)`);
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(center.x, center.y, baseRadius * 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(${primary}, 0.85)`;
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 3; i++) {
      const start = nowMs * 0.008 * (i % 2 === 0 ? 1 : -1.3) + i * 2.1;
      ctx.beginPath();
      ctx.arc(center.x, center.y, baseRadius * (1.05 + i * 0.2), start, start + 1.4);
      ctx.stroke();
    }
  }

  private drawLaserBeam(
    ctx: CanvasRenderingContext2D,
    ox: number,
    oy: number,
    tx: number,
    ty: number,
    nowMs: number
  ): void {
    const flicker = 1 + Math.sin(nowMs * 0.06) * 0.18;

    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255, 92, 24, 0.55)";
    ctx.lineWidth = 18 * flicker;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 210, 90, 0.85)";
    ctx.lineWidth = 8 * flicker;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    const flare = ctx.createRadialGradient(tx, ty, 2, tx, ty, 28 * flicker);
    flare.addColorStop(0, "rgba(255,255,255,0.95)");
    flare.addColorStop(0.4, "rgba(255,120,24,0.75)");
    flare.addColorStop(1, "rgba(255,60,0,0)");
    ctx.fillStyle = flare;
    ctx.beginPath();
    ctx.arc(tx, ty, 28 * flicker, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawHandsOverlay(
    ctx: CanvasRenderingContext2D,
    hands: HandPose[],
    aimTarget: Point2D | null,
    power: GestureFrameOutput["power"],
    chargeLevel: number
  ): void {
    ctx.save();
    const tipIndices = new Set([4, 8, 12, 16, 20]);
    const tipToFinger: Record<number, number> = { 4: 0, 8: 1, 12: 2, 16: 3, 20: 4 };

    for (const hand of hands) {
      const pts = hand.landmarksCanvas;
      ctx.strokeStyle =
        power === "hammer"
          ? "rgba(224, 242, 254, 0.55)"
          : hand.isLaserPose
            ? "rgba(255, 138, 42, 0.72)"
            : hand.isOpenPalm
              ? "rgba(56, 189, 248, 0.68)"
              : "rgba(148, 163, 184, 0.55)";
      ctx.lineWidth = 2.2;
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.beginPath();
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
        ctx.stroke();
      }

      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        if (tipIndices.has(i)) {
          const ext = hand.fingerExtended[tipToFinger[i]];
          ctx.fillStyle = ext ? "#38bdf8" : "rgba(148, 163, 184, 0.65)";
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, ext ? 5 : 2.6, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (aimTarget && hands.length > 0) {
      this.drawReticle(ctx, aimTarget, power === "supercharging", chargeLevel);
    }
    ctx.restore();
  }

  private drawReticle(
    ctx: CanvasRenderingContext2D,
    pt: Point2D,
    isSuper: boolean,
    chargeLevel: number
  ): void {
    ctx.save();
    const color = isSuper ? "rgba(56, 189, 248, 0.94)" : "rgba(255, 138, 42, 0.94)";
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 16, 0, Math.PI * 2);
    ctx.stroke();

    if (chargeLevel > 0.04) {
      ctx.strokeStyle = chargeLevel >= 0.28 ? "#22c55e" : "#facc15";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(
        pt.x,
        pt.y,
        22,
        -Math.PI * 0.5,
        -Math.PI * 0.5 + Math.PI * 2 * Math.min(1, chargeLevel)
      );
      ctx.stroke();
    }

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pt.x - 24, pt.y);
    ctx.lineTo(pt.x - 10, pt.y);
    ctx.moveTo(pt.x + 10, pt.y);
    ctx.lineTo(pt.x + 24, pt.y);
    ctx.moveTo(pt.x, pt.y - 24);
    ctx.lineTo(pt.x, pt.y - 10);
    ctx.moveTo(pt.x, pt.y + 10);
    ctx.lineTo(pt.x, pt.y + 24);
    ctx.stroke();
    ctx.restore();
  }

  private compositeSegmentedPerson(video: HTMLVideoElement, mirror: boolean): void {
    const pw = this.personCanvas.width;
    const ph = this.personCanvas.height;
    const ctx = this.personCtx;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, pw, ph);

    if (mirror) {
      ctx.translate(pw, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, 0, 0, pw, ph);
    ctx.globalCompositeOperation = "destination-in";
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.maskCanvas, 0, 0, pw, ph);
    ctx.restore();
    ctx.globalCompositeOperation = "source-over";
  }

  private drawVideoToContext(
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    w: number,
    h: number,
    mirror: boolean
  ): void {
    ctx.save();
    if (mirror) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, w, h);
    ctx.restore();
  }
}

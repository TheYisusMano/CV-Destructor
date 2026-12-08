import type { DetectedBox, Point2D } from "./types";

export type ShatterMode = "none" | "second-hit" | "multi";

export interface RigidBody {
  id: number;
  kind: "widget" | "half" | "shard";
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVelocity: number;
  width: number;
  height: number;
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  pinned: boolean;
  hits: number;
  label?: string;
  cutEdge?: "top" | "bottom" | "left" | "right";
  moltenHeat: number;
  cutTimestampMs: number;
  mass: number;
  invMass: number;
  inertia: number;
  invInertia: number;
}

export interface ImpactOutcome {
  unpinned: RigidBody[];
  shatteredCount: number;
  hitCount: number;
}

export interface LaserSliceOutcome {
  unpinned: RigidBody[];
  slicedCount: number;
  hitCount: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeSplitStops(count: number, irregular: boolean): number[] {
  if (count <= 1) return [0, 1];
  const stops = [0];
  if (!irregular) {
    for (let i = 1; i < count; i++) {
      stops.push(i / count);
    }
    stops.push(1);
    return stops;
  }

  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const w = 0.7 + Math.random() * 0.6;
    weights.push(w);
    sum += w;
  }
  let acc = 0;
  for (let i = 0; i < count - 1; i++) {
    acc += weights[i] / sum;
    stops.push(acc);
  }
  stops.push(1);
  return stops;
}

function getCorners(b: RigidBody): [Point2D, Point2D, Point2D, Point2D] {
  const hw = b.width * 0.5;
  const hh = b.height * 0.5;
  const cos = Math.cos(b.angle);
  const sin = Math.sin(b.angle);

  const rotate = (lx: number, ly: number): Point2D => ({
    x: b.x + lx * cos - ly * sin,
    y: b.y + lx * sin + ly * cos,
  });

  return [rotate(-hw, -hh), rotate(hw, -hh), rotate(hw, hh), rotate(-hw, hh)];
}

function closestPointOnOBB(b: RigidBody, px: number, py: number): Point2D {
  const dx = px - b.x;
  const dy = py - b.y;
  const cos = Math.cos(-b.angle);
  const sin = Math.sin(-b.angle);
  const lx = clamp(dx * cos - dy * sin, -b.width * 0.5, b.width * 0.5);
  const ly = clamp(dx * sin + dy * cos, -b.height * 0.5, b.height * 0.5);

  const rCos = Math.cos(b.angle);
  const rSin = Math.sin(b.angle);
  return {
    x: b.x + lx * rCos - ly * rSin,
    y: b.y + lx * rSin + ly * rCos,
  };
}

function createRigidBody(
  id: number,
  kind: RigidBody["kind"],
  x: number,
  y: number,
  width: number,
  height: number,
  srcX: number,
  srcY: number,
  srcW: number,
  srcH: number,
  pinned: boolean,
  label?: string
): RigidBody {
  const w = Math.max(8, width);
  const h = Math.max(8, height);
  const mass = Math.max(0.4, (w * h) / 2400);
  const inertia = Math.max(40, (mass * (w * w + h * h)) / 12);

  return {
    id,
    kind,
    x,
    y,
    vx: 0,
    vy: 0,
    angle: 0,
    angularVelocity: 0,
    width: w,
    height: h,
    srcX,
    srcY,
    srcW,
    srcH,
    pinned,
    hits: 0,
    label,
    moltenHeat: 0,
    cutTimestampMs: 0,
    mass,
    invMass: 1 / mass,
    inertia,
    invInertia: 1 / inertia,
  };
}

export class PhysicsWorld {
  private bodies: RigidBody[] = [];
  private nextId = 1;
  private worldWidth = 1280;
  private floorY = 716;

  private pointer = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 26,
    active: false,
  };

  setBounds(width: number, floorY: number): void {
    this.worldWidth = Math.max(100, width);
    this.floorY = clamp(floorY, 60, 4000);
  }

  getFloorY(): number {
    return this.floorY;
  }

  loadBoxes(boxes: DetectedBox[]): void {
    this.bodies = [];
    for (const box of boxes) {
      if (box.w < 12 || box.h < 12) continue;
      this.bodies.push(
        createRigidBody(
          this.nextId++,
          "widget",
          box.x + box.w * 0.5,
          box.y + box.h * 0.5,
          box.w,
          box.h,
          box.x,
          box.y,
          box.w,
          box.h,
          true,
          box.label
        )
      );
    }
  }

  clear(): void {
    this.bodies = [];
    this.pointer.active = false;
  }

  getBodies(): readonly RigidBody[] {
    return this.bodies;
  }

  getDynamicBodies(): RigidBody[] {
    return this.bodies.filter((b) => !b.pinned);
  }

  getPinnedCount(): number {
    let count = 0;
    for (const b of this.bodies) {
      if (b.pinned) count += 1;
    }
    return count;
  }

  findHoveredPinnedBody(px: number, py: number): RigidBody | null {
    let best: RigidBody | null = null;
    let bestArea = Infinity;
    for (const b of this.bodies) {
      if (!b.pinned) continue;
      const hw = b.width * 0.5;
      const hh = b.height * 0.5;
      if (px >= b.x - hw && px <= b.x + hw && py >= b.y - hh && py <= b.y + hh) {
        const area = b.width * b.height;
        if (area < bestArea) {
          bestArea = area;
          best = b;
        }
      }
    }
    return best;
  }

  setPointerCollider(
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    active: boolean
  ): void {
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.vx = vx;
    this.pointer.vy = vy;
    this.pointer.radius = radius;
    this.pointer.active = active;
  }

  applyImpact(
    ix: number,
    iy: number,
    radius: number,
    power: number,
    options: { shatterMode?: ShatterMode; shatterDirectHits?: boolean } = {}
  ): ImpactOutcome {
    const shatterMode: ShatterMode =
      options.shatterMode ??
      (options.shatterDirectHits === false ? "none" : "second-hit");
    const unpinned: RigidBody[] = [];
    let shatteredCount = 0;
    let hitCount = 0;

    const snapshot = [...this.bodies];
    for (const body of snapshot) {
      const closest = closestPointOnOBB(body, ix, iy);
      const dx = body.x - ix;
      const dy = body.y - iy;
      const distEdge = Math.hypot(closest.x - ix, closest.y - iy);
      if (distEdge > radius) continue;

      hitCount += 1;
      const falloff = clamp(1 - distEdge / Math.max(1, radius * 1.15), 0.25, 1);
      const isDirect = distEdge <= Math.max(22, Math.min(body.width, body.height) * 0.45);
      const canBreak =
        (body.kind === "widget" || body.kind === "half") &&
        (body.width >= 26 || body.height >= 26);

      const shouldShatter =
        canBreak &&
        isDirect &&
        ((shatterMode === "multi") ||
          (shatterMode === "second-hit" && (!body.pinned || power >= 1.65)));

      if (shouldShatter) {
        if (body.pinned) {
          body.pinned = false;
          unpinned.push(body);
        }
        this.shatterWidget(
          body,
          ix,
          iy,
          power,
          shatterMode === "multi" ? "multi" : "default"
        );
        shatteredCount += 1;
        continue;
      }

      if (body.pinned) {
        body.pinned = false;
        body.hits = 1;
        unpinned.push(body);
      } else {
        body.hits += 1;
      }

      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = dx / len;
      const ny = dy / len;
      const impulse = (290 + 400 * falloff) * Math.min(1.6, power);

      body.vx += nx * impulse + (Math.random() - 0.5) * 90;
      body.vy += ny * impulse - 240 * falloff;
      body.angularVelocity +=
        ((closest.x - body.x) * ny - (closest.y - body.y) * nx) * 0.08 +
        (Math.random() - 0.5) * 7.2;
    }

    return { unpinned, shatteredCount, hitCount };
  }

  applyLaserSlice(
    ix: number,
    iy: number,
    cutDx: number,
    cutDy: number,
    nowMs: number,
    radius = 18
  ): LaserSliceOutcome {
    const unpinned: RigidBody[] = [];
    let slicedCount = 0;
    let hitCount = 0;

    const snapshot = [...this.bodies];
    for (const body of snapshot) {
      if (nowMs - body.cutTimestampMs < 500) {
        const recentDist = Math.hypot(body.x - ix, body.y - iy);
        if (recentDist <= Math.max(body.width, body.height)) {
          hitCount += 1;
        }
        continue;
      }

      const closest = closestPointOnOBB(body, ix, iy);
      const distEdge = Math.hypot(closest.x - ix, closest.y - iy);
      if (distEdge > radius) continue;

      hitCount += 1;

      if (body.pinned) {
        body.pinned = false;
        body.hits = Math.max(1, body.hits);
        unpinned.push(body);
      }

      const splittable =
        (body.kind === "widget" || body.kind === "half") &&
        Math.max(body.width, body.height) >= 28 &&
        Math.min(body.width, body.height) >= 16;

      if (splittable) {
        const halves = this.splitBodyInTwo(body, cutDx, cutDy, nowMs);
        if (halves.length > 0) {
          slicedCount += 1;
          continue;
        }
      }

      // Already small piece: scorch & thermal nudge
      body.moltenHeat = 1;
      body.hits += 1;
      body.vx += (Math.random() - 0.5) * 140;
      body.vy -= 120 + Math.random() * 80;
      body.angularVelocity += (Math.random() - 0.5) * 8;
    }

    this.capDynamicBodies();
    return { unpinned, slicedCount, hitCount };
  }

  splitBodyInTwo(
    body: RigidBody,
    cutDx: number,
    cutDy: number,
    nowMs: number
  ): RigidBody[] {
    if (body.width < 28 && body.height < 28) {
      return [];
    }

    const idx = this.bodies.findIndex((b) => b.id === body.id);
    if (idx >= 0) {
      this.bodies.splice(idx, 1);
    }

    const absDx = Math.abs(cutDx);
    const absDy = Math.abs(cutDy);
    let splitHorizontally: boolean;
    if (absDx + absDy < 1e-3) {
      splitHorizontally = body.height >= body.width;
    } else if (absDx >= absDy) {
      splitHorizontally = body.height >= 26;
    } else {
      splitHorizontally = body.width < 26;
    }

    const ratio = 0.45 + Math.random() * 0.1;
    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);
    const sep = 115 + Math.random() * 55;
    const halves: RigidBody[] = [];

    if (splitHorizontally) {
      const h1 = body.height * ratio;
      const h2 = body.height - h1;
      const ly1 = -body.height * 0.5 + h1 * 0.5;
      const ly2 = body.height * 0.5 - h2 * 0.5;

      const topHalf = createRigidBody(
        this.nextId++,
        "half",
        body.x - ly1 * sin,
        body.y + ly1 * cos,
        body.width,
        h1,
        body.srcX,
        body.srcY,
        body.srcW,
        body.srcH * ratio,
        false,
        body.label
      );
      topHalf.cutEdge = "bottom";
      topHalf.vx = body.vx * 0.65 + sin * sep + (Math.random() - 0.5) * 45;
      topHalf.vy = body.vy * 0.65 - cos * sep - 80;
      topHalf.angularVelocity = body.angularVelocity * 0.5 - 2.4;

      const bottomHalf = createRigidBody(
        this.nextId++,
        "half",
        body.x - ly2 * sin,
        body.y + ly2 * cos,
        body.width,
        h2,
        body.srcX,
        body.srcY + body.srcH * ratio,
        body.srcW,
        body.srcH * (1 - ratio),
        false,
        body.label
      );
      bottomHalf.cutEdge = "top";
      bottomHalf.vx = body.vx * 0.65 - sin * sep + (Math.random() - 0.5) * 45;
      bottomHalf.vy = body.vy * 0.65 + cos * sep - 40;
      bottomHalf.angularVelocity = body.angularVelocity * 0.5 + 2.4;

      halves.push(topHalf, bottomHalf);
    } else {
      const w1 = body.width * ratio;
      const w2 = body.width - w1;
      const lx1 = -body.width * 0.5 + w1 * 0.5;
      const lx2 = body.width * 0.5 - w2 * 0.5;

      const leftHalf = createRigidBody(
        this.nextId++,
        "half",
        body.x + lx1 * cos,
        body.y + lx1 * sin,
        w1,
        body.height,
        body.srcX,
        body.srcY,
        body.srcW * ratio,
        body.srcH,
        false,
        body.label
      );
      leftHalf.cutEdge = "right";
      leftHalf.vx = body.vx * 0.65 - cos * sep;
      leftHalf.vy = body.vy * 0.65 - sin * sep - 110;
      leftHalf.angularVelocity = body.angularVelocity * 0.5 - 2.8;

      const rightHalf = createRigidBody(
        this.nextId++,
        "half",
        body.x + lx2 * cos,
        body.y + lx2 * sin,
        w2,
        body.height,
        body.srcX + body.srcW * ratio,
        body.srcY,
        body.srcW * (1 - ratio),
        body.srcH,
        false,
        body.label
      );
      rightHalf.cutEdge = "left";
      rightHalf.vx = body.vx * 0.65 + cos * sep;
      rightHalf.vy = body.vy * 0.65 + sin * sep - 110;
      rightHalf.angularVelocity = body.angularVelocity * 0.5 + 2.8;

      halves.push(leftHalf, rightHalf);
    }

    for (const half of halves) {
      half.angle = body.angle;
      half.hits = Math.max(1, body.hits);
      half.moltenHeat = 1;
      half.cutTimestampMs = nowMs;
      this.bodies.push(half);
    }

    return halves;
  }

  spawnAndDropBox(
    box: DetectedBox,
    ix: number,
    iy: number,
    power: number
  ): RigidBody {
    const body = createRigidBody(
      this.nextId++,
      "widget",
      box.x + box.w * 0.5,
      box.y + box.h * 0.5,
      box.w,
      box.h,
      box.x,
      box.y,
      box.w,
      box.h,
      false,
      box.label
    );
    body.hits = 1;
    const dx = body.x - ix;
    const dy = body.y - iy;
    const len = Math.max(1, Math.hypot(dx, dy));
    body.vx = (dx / len) * 180 + (Math.random() - 0.5) * 140;
    body.vy = -170 * Math.min(1.4, power);
    body.angularVelocity = (Math.random() - 0.5) * 6.5;
    this.bodies.push(body);
    return body;
  }

  triggerEarthquake(): RigidBody[] {
    const unpinned: RigidBody[] = [];
    for (const b of this.bodies) {
      if (!b.pinned) continue;
      b.pinned = false;
      b.hits = Math.max(1, b.hits);
      b.vx += (Math.random() - 0.5) * 140;
      b.vy += -60 - Math.random() * 140;
      b.angularVelocity += (Math.random() - 0.5) * 3.8;
      unpinned.push(b);
    }
    return unpinned;
  }

  step(dtSec: number): void {
    const dt = clamp(dtSec, 0.001, 0.04);
    const subSteps = 2;
    const subDt = dt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      this.stepSub(subDt);
    }
  }

  shatterBody(
    bodyId: number,
    ix: number,
    iy: number,
    power: number,
    variant: "default" | "multi" = "multi"
  ): boolean {
    const body = this.bodies.find((b) => b.id === bodyId);
    if (!body) return false;
    if (body.pinned) body.pinned = false;
    this.shatterWidget(body, ix, iy, power, variant);
    return true;
  }

  private capDynamicBodies(): void {
    if (this.bodies.length <= 140) return;
    let oldestIdx = this.bodies.findIndex(
      (b) => !b.pinned && (b.kind === "shard" || b.kind === "half")
    );
    while (this.bodies.length > 140 && oldestIdx >= 0) {
      this.bodies.splice(oldestIdx, 1);
      oldestIdx = this.bodies.findIndex(
        (b) => !b.pinned && (b.kind === "shard" || b.kind === "half")
      );
    }
  }

  private shatterWidget(
    body: RigidBody,
    ix: number,
    iy: number,
    power: number,
    variant: "default" | "multi" = "default"
  ): void {
    const idx = this.bodies.findIndex((b) => b.id === body.id);
    if (idx >= 0) {
      this.bodies.splice(idx, 1);
    }

    let cols = body.width > body.height * 1.45 ? 3 : 2;
    let rows = body.height > body.width * 1.45 ? 3 : 2;

    if (variant === "multi") {
      cols = body.width >= 76 ? 3 : 2;
      rows = body.height >= 76 ? 3 : 2;
      if (cols === 2 && rows === 2) {
        if (body.width >= 50 && body.width >= body.height) {
          cols = 3;
        } else if (body.height >= 50) {
          rows = 3;
        }
      }
    }

    const colStops = computeSplitStops(cols, variant === "multi");
    const rowStops = computeSplitStops(rows, variant === "multi");

    const cos = Math.cos(body.angle);
    const sin = Math.sin(body.angle);

    for (let r = 0; r < rows; r++) {
      const v0 = rowStops[r];
      const v1 = rowStops[r + 1];
      const dv = v1 - v0;
      const pieceH = body.height * dv;
      const localY = -body.height * 0.5 + (v0 + dv * 0.5) * body.height;

      for (let c = 0; c < cols; c++) {
        const u0 = colStops[c];
        const u1 = colStops[c + 1];
        const du = u1 - u0;
        const pieceW = body.width * du;
        const localX = -body.width * 0.5 + (u0 + du * 0.5) * body.width;

        const wx = body.x + localX * cos - localY * sin;
        const wy = body.y + localX * sin + localY * cos;

        const shard = createRigidBody(
          this.nextId++,
          "shard",
          wx,
          wy,
          pieceW,
          pieceH,
          body.srcX + u0 * body.srcW,
          body.srcY + v0 * body.srcH,
          du * body.srcW,
          dv * body.srcH,
          false
        );

        shard.angle = body.angle + (Math.random() - 0.5) * 0.35;
        const dx = wx - ix;
        const dy = wy - iy;
        const len = Math.max(1, Math.hypot(dx, dy));
        const speed = (240 + Math.random() * 380) * Math.min(1.5, power);
        shard.vx = body.vx * 0.4 + (dx / len) * speed;
        shard.vy = body.vy * 0.4 + (dy / len) * speed - 200;
        shard.angularVelocity = (Math.random() - 0.5) * 14;

        this.bodies.push(shard);
      }
    }

    this.capDynamicBodies();
  }

  private stepSub(dt: number): void {
    const gravity = 1180;
    const linearDamping = Math.exp(-0.45 * dt);
    const angularDamping = Math.exp(-1.4 * dt);

    for (const b of this.bodies) {
      if (b.moltenHeat > 0) {
        b.moltenHeat = Math.max(0, b.moltenHeat - dt * 0.65);
      }
      if (b.pinned) continue;
      b.vy += gravity * dt;
      b.vx *= linearDamping;
      b.vy *= linearDamping;
      b.angularVelocity *= angularDamping;

      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.angularVelocity * dt;
    }

    // Solve kinematic hand/hammer push on fallen bodies
    if (this.pointer.active) {
      this.solvePointerCollisions();
    }

    // Two solver iterations keep stacked bodies firm without sinking through floor
    const n = this.bodies.length;
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < n; i++) {
        const a = this.bodies[i];
        for (let j = i + 1; j < n; j++) {
          const b = this.bodies[j];
          if (a.pinned && b.pinned) continue;
          // Skip shard-vs-pinned to keep shattered bursts spraying cleanly
          if ((a.kind === "shard" && b.pinned) || (b.kind === "shard" && a.pinned)) {
            continue;
          }
          this.resolveOBBCollision(a, b);
        }
      }

      // Floor (taskbar) & left/right wall collisions
      for (const b of this.bodies) {
        if (!b.pinned) {
          this.solveBounds(b);
        }
      }
    }
  }

  private solvePointerCollisions(): void {
    const px = this.pointer.x;
    const py = this.pointer.y;
    const pr = this.pointer.radius;
    const pSpeed = Math.hypot(this.pointer.vx, this.pointer.vy);
    if (pSpeed < 20) return;

    for (const b of this.bodies) {
      if (b.pinned) continue;
      const closest = closestPointOnOBB(b, px, py);
      const dx = closest.x - px;
      const dy = closest.y - py;
      const dist = Math.hypot(dx, dy);
      if (dist >= pr) continue;

      const overlap = pr - dist;
      const nx = dist > 1e-4 ? dx / dist : 0;
      const ny = dist > 1e-4 ? dy / dist : -1;

      b.x += nx * overlap;
      b.y += ny * overlap;

      const kickScale = 0.45;
      b.vx = clamp(b.vx + this.pointer.vx * kickScale + nx * 85, -1400, 1400);
      b.vy = clamp(b.vy + this.pointer.vy * kickScale + ny * 85 - 40, -1400, 1400);
      b.angularVelocity += ((closest.x - b.x) * ny - (closest.y - b.y) * nx) * 0.05;
    }
  }

  private solveBounds(b: RigidBody): void {
    const corners = getCorners(b);
    let maxBelow = 0;
    let deepCornerSumX = 0;
    let deepCount = 0;

    for (const c of corners) {
      const pen = c.y - this.floorY;
      if (pen > 0) {
        if (pen > maxBelow) maxBelow = pen;
        deepCornerSumX += c.x;
        deepCount += 1;
      }
    }

    if (maxBelow > 0 && deepCount > 0) {
      b.y -= maxBelow;
      const contactX = deepCornerSumX / deepCount;
      const rx = contactX - b.x;
      const ry = this.floorY - b.y;

      const vContactX = b.vx - b.angularVelocity * ry;
      const vContactY = b.vy + b.angularVelocity * rx;

      if (vContactY > 0) {
        const restitution = vContactY > 110 ? 0.28 : 0;
        const rn = rx;
        const denom = b.invMass + rn * rn * b.invInertia;
        const j = (-(1 + restitution) * vContactY) / Math.max(1e-5, denom);

        b.vy += j * b.invMass;
        b.angularVelocity += rx * j * b.invInertia;

        // Horizontal floor friction
        const rt = -ry;
        const denomT = b.invMass + rt * rt * b.invInertia;
        let jt = -vContactX / Math.max(1e-5, denomT);
        const maxFriction = Math.abs(j) * 0.55;
        jt = clamp(jt, -maxFriction, maxFriction);

        b.vx += jt * b.invMass;
        b.angularVelocity += -ry * jt * b.invInertia;

        if (Math.abs(b.vy) < 18 && Math.abs(b.vx) < 16 && Math.abs(b.angularVelocity) < 0.45) {
          b.vx *= 0.8;
          b.angularVelocity *= 0.75;
        }
      }
    }

    // Left, right & ceiling bounds
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    for (const c of getCorners(b)) {
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
    }

    if (minY < 0) {
      b.y += -minY;
      if (b.vy < 0) b.vy = -b.vy * 0.35;
    }

    if (minX < 0) {
      b.x += -minX;
      if (b.vx < 0) b.vx = -b.vx * 0.35;
    } else if (maxX > this.worldWidth) {
      b.x -= maxX - this.worldWidth;
      if (b.vx > 0) b.vx = -b.vx * 0.35;
    }
  }

  private resolveOBBCollision(a: RigidBody, b: RigidBody): void {
    const broadR =
      (Math.hypot(a.width, a.height) + Math.hypot(b.width, b.height)) * 0.5;
    if (Math.abs(a.x - b.x) > broadR || Math.abs(a.y - b.y) > broadR) {
      return;
    }

    const cornersA = getCorners(a);
    const cornersB = getCorners(b);

    const axes: Point2D[] = [
      { x: Math.cos(a.angle), y: Math.sin(a.angle) },
      { x: -Math.sin(a.angle), y: Math.cos(a.angle) },
      { x: Math.cos(b.angle), y: Math.sin(b.angle) },
      { x: -Math.sin(b.angle), y: Math.cos(b.angle) },
    ];

    let minOverlap = Infinity;
    let bestAxis: Point2D = { x: 0, y: 1 };

    for (const axis of axes) {
      let minA = Infinity;
      let maxA = -Infinity;
      for (const p of cornersA) {
        const proj = p.x * axis.x + p.y * axis.y;
        if (proj < minA) minA = proj;
        if (proj > maxA) maxA = proj;
      }

      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of cornersB) {
        const proj = p.x * axis.x + p.y * axis.y;
        if (proj < minB) minB = proj;
        if (proj > maxB) maxB = proj;
      }

      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) return;

      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestAxis = axis;
      }
    }

    // Ensure normal points from A toward B
    const abX = b.x - a.x;
    const abY = b.y - a.y;
    let nx = bestAxis.x;
    let ny = bestAxis.y;
    if (abX * nx + abY * ny < 0) {
      nx = -nx;
      ny = -ny;
    }

    const invMassA = a.pinned ? 0 : a.invMass;
    const invMassB = b.pinned ? 0 : b.invMass;
    const invInA = a.pinned ? 0 : a.invInertia;
    const invInB = b.pinned ? 0 : b.invInertia;
    const totalInvMass = invMassA + invMassB;
    if (totalInvMass <= 0) return;

    // Positional separation (slop prevents jitter)
    const slop = 0.4;
    const corr = Math.max(0, minOverlap - slop) * 0.72 / totalInvMass;
    if (!a.pinned) {
      a.x -= nx * corr * invMassA;
      a.y -= ny * corr * invMassA;
    }
    if (!b.pinned) {
      b.x += nx * corr * invMassB;
      b.y += ny * corr * invMassB;
    }

    // Estimate contact point as midpoint of closest vertices along collision normal
    let contactX = (a.x + b.x) * 0.5;
    let contactY = (a.y + b.y) * 0.5;
    let bestProjA = -Infinity;
    let vertA = cornersA[0];
    for (const p of cornersA) {
      const pr = p.x * nx + p.y * ny;
      if (pr > bestProjA) {
        bestProjA = pr;
        vertA = p;
      }
    }
    let bestProjB = Infinity;
    let vertB = cornersB[0];
    for (const p of cornersB) {
      const pr = p.x * nx + p.y * ny;
      if (pr < bestProjB) {
        bestProjB = pr;
        vertB = p;
      }
    }
    contactX = (vertA.x + vertB.x) * 0.5;
    contactY = (vertA.y + vertB.y) * 0.5;

    const rAx = contactX - a.x;
    const rAy = contactY - a.y;
    const rBx = contactX - b.x;
    const rBy = contactY - b.y;

    const vAx = (a.pinned ? 0 : a.vx) - (a.pinned ? 0 : a.angularVelocity) * rAy;
    const vAy = (a.pinned ? 0 : a.vy) + (a.pinned ? 0 : a.angularVelocity) * rAx;
    const vBx = (b.pinned ? 0 : b.vx) - (b.pinned ? 0 : b.angularVelocity) * rBy;
    const vBy = (b.pinned ? 0 : b.vy) + (b.pinned ? 0 : b.angularVelocity) * rBx;

    const relVx = vBx - vAx;
    const relVy = vBy - vAy;
    const velAlongNormal = relVx * nx + relVy * ny;
    if (velAlongNormal > 0) return;

    const rACrossN = rAx * ny - rAy * nx;
    const rBCrossN = rBx * ny - rBy * nx;
    const denom =
      totalInvMass +
      rACrossN * rACrossN * invInA +
      rBCrossN * rBCrossN * invInB;

    const restitution = Math.abs(velAlongNormal) > 95 ? 0.25 : 0;
    const j = (-(1 + restitution) * velAlongNormal) / Math.max(1e-5, denom);

    if (!a.pinned) {
      a.vx -= j * nx * invMassA;
      a.vy -= j * ny * invMassA;
      a.angularVelocity -= rACrossN * j * invInA;
    }
    if (!b.pinned) {
      b.vx += j * nx * invMassB;
      b.vy += j * ny * invMassB;
      b.angularVelocity += rBCrossN * j * invInB;
    }

    // Tangent friction impulse
    let tx = relVx - velAlongNormal * nx;
    let ty = relVy - velAlongNormal * ny;
    const tLen = Math.hypot(tx, ty);
    if (tLen > 1e-4) {
      tx /= tLen;
      ty /= tLen;
      const rACrossT = rAx * ty - rAy * tx;
      const rBCrossT = rBx * ty - rBy * tx;
      const denomT =
        totalInvMass +
        rACrossT * rACrossT * invInA +
        rBCrossT * rBCrossT * invInB;
      let jt = (-(relVx * tx + relVy * ty)) / Math.max(1e-5, denomT);
      const maxF = Math.abs(j) * 0.45;
      jt = clamp(jt, -maxF, maxF);

      if (!a.pinned) {
        a.vx -= jt * tx * invMassA;
        a.vy -= jt * ty * invMassA;
        a.angularVelocity -= rACrossT * jt * invInA;
      }
      if (!b.pinned) {
        b.vx += jt * tx * invMassB;
        b.vy += jt * ty * invMassB;
        b.angularVelocity += rBCrossT * jt * invInB;
      }
    }
  }
}

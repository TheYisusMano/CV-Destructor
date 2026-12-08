import { describe, expect, it } from "vitest";
import { PhysicsWorld } from "./physics";

describe("PhysicsWorld", () => {
  it("keeps pinned widgets static until struck, then settles on the floor", () => {
    const world = new PhysicsWorld();
    world.setBounds(1280, 680);
    world.loadBoxes([
      { x: 100, y: 100, w: 80, h: 80, label: "Chrome" },
      { x: 600, y: 100, w: 80, h: 80, label: "Docs" },
    ]);

    world.step(0.03);
    expect(world.getPinnedCount()).toBe(2);
    expect(world.getDynamicBodies()).toHaveLength(0);

    // Glancing blow near Chrome unpins it without touching Docs
    const outcome = world.applyImpact(180, 140, 90, 0.85, {
      shatterDirectHits: false,
    });
    expect(outcome.unpinned).toHaveLength(1);
    expect(world.getPinnedCount()).toBe(1);

    for (let i = 0; i < 120; i++) {
      world.step(0.016);
    }

    const fallen = world.getDynamicBodies();
    expect(fallen).toHaveLength(1);
    // Settled on or above floorY (680)
    expect(fallen[0].y + fallen[0].height * 0.5).toBeLessThanOrEqual(684);
    expect(fallen[0].y).toBeGreaterThan(550);
  });

  it("detaches whole widget on 1st direct hammer hit and shatters into shards on 2nd hit", () => {
    const world = new PhysicsWorld();
    world.setBounds(1280, 700);
    world.loadBoxes([{ x: 200, y: 200, w: 96, h: 96 }]);

    // 1st hit detaches the whole recognizable app intact
    const firstHit = world.applyImpact(248, 248, 80, 1.25, {
      shatterDirectHits: true,
    });
    expect(firstHit.unpinned).toHaveLength(1);
    expect(firstHit.shatteredCount).toBe(0);
    expect(world.getDynamicBodies()).toHaveLength(1);
    expect(world.getDynamicBodies()[0].kind).toBe("widget");

    // 2nd direct hit at its current position shatters it into 4 cropped shards
    const falling = world.getDynamicBodies()[0];
    const secondHit = world.applyImpact(falling.x, falling.y, 80, 1.25, {
      shatterDirectHits: true,
    });
    expect(secondHit.shatteredCount).toBe(1);

    const shards = world.getDynamicBodies();
    expect(shards.length).toBe(4);
    expect(shards.every((s) => s.kind === "shard")).toBe(true);
    // Shards preserve slices inside the original 96x96 box
    expect(shards.every((s) => s.srcX >= 200 && s.srcY >= 200)).toBe(true);
  });

  it("stacks falling bodies on top of each other instead of passing through", () => {
    const world = new PhysicsWorld();
    world.setBounds(1000, 600);
    world.loadBoxes([
      { x: 460, y: 480, w: 80, h: 80 },
      { x: 460, y: 220, w: 80, h: 80 },
    ]);

    world.triggerEarthquake();
    // Neutralize random earthquake jitter to verify pure vertical OBB stacking
    for (const b of world.getDynamicBodies()) {
      b.vx = 0;
      b.angularVelocity = 0;
    }

    for (let i = 0; i < 150; i++) {
      world.step(0.016);
    }

    const bodies = world.getDynamicBodies().sort((a, b) => a.y - b.y);
    expect(bodies).toHaveLength(2);
    // Top body rests distinctly above bottom body (~80px center-to-center)
    expect(bodies[1].y - bodies[0].y).toBeGreaterThan(68);
  });

  it("lets kinematic hand/hammer pointer kick fallen bodies on the floor", () => {
    const world = new PhysicsWorld();
    world.setBounds(1280, 600);
    world.loadBoxes([{ x: 300, y: 500, w: 80, h: 80 }]);
    world.triggerEarthquake();

    for (let i = 0; i < 40; i++) {
      world.step(0.016);
    }

    const body = world.getDynamicBodies()[0];
    const beforeX = body.x;
    world.setPointerCollider(body.x - 10, body.y, 900, -250, 36, true);
    world.step(0.016);

    expect(body.x).toBeGreaterThan(beforeX);
    expect(body.vx).toBeGreaterThan(100);
  });

  it("shatters directly hit widget immediately into multi-pieces in hammer (multi) mode vs intact on 1st fist hit", () => {
    const fistWorld = new PhysicsWorld();
    fistWorld.setBounds(1280, 700);
    fistWorld.loadBoxes([{ x: 200, y: 200, w: 96, h: 96, label: "App" }]);

    // Fist / orb 1st hit detaches intact widget
    const fistHit = fistWorld.applyImpact(248, 248, 80, 1.2, {
      shatterMode: "second-hit",
    });
    expect(fistHit.unpinned).toHaveLength(1);
    expect(fistHit.shatteredCount).toBe(0);
    expect(fistWorld.getDynamicBodies()).toHaveLength(1);
    expect(fistWorld.getDynamicBodies()[0].kind).toBe("widget");

    // Hammer ("multi") shatters a pinned 96x96 widget immediately into 4..9 shards
    const hammerWorld = new PhysicsWorld();
    hammerWorld.setBounds(1280, 700);
    hammerWorld.loadBoxes([
      { x: 200, y: 200, w: 96, h: 96, label: "Target" },
      { x: 328, y: 200, w: 80, h: 80, label: "Neighbor" },
    ]);

    const hammerHit = hammerWorld.applyImpact(248, 248, 120, 1.35, {
      shatterMode: "multi",
    });
    expect(hammerHit.shatteredCount).toBe(1);
    expect(hammerHit.unpinned).toHaveLength(2);

    const dynamic = hammerWorld.getDynamicBodies();
    const shards = dynamic.filter((b) => b.kind === "shard");
    const intactNeighbors = dynamic.filter((b) => b.kind === "widget");
    expect(shards.length).toBeGreaterThanOrEqual(4);
    expect(shards.length).toBeLessThanOrEqual(9);
    expect(intactNeighbors).toHaveLength(1);
    expect(intactNeighbors[0].label).toBe("Neighbor");
  });

  it("slices widget cleanly into 2 molten halves on laser pass with 500ms anti-recut protection", () => {
    const world = new PhysicsWorld();
    world.setBounds(1280, 700);
    world.loadBoxes([{ x: 400, y: 240, w: 100, h: 80, label: "Card" }]);

    // Horizontal sweep splits widget into top & bottom halves
    const sliceRes = world.applyLaserSlice(450, 280, 32, 2, 1000, 18);
    expect(sliceRes.slicedCount).toBe(1);
    expect(sliceRes.unpinned).toHaveLength(1);

    const halves = world.getDynamicBodies();
    expect(halves).toHaveLength(2);
    expect(halves.every((h) => h.kind === "half")).toBe(true);
    expect(halves.every((h) => h.moltenHeat === 1)).toBe(true);
    expect(halves.map((h) => h.cutEdge).sort()).toEqual(["bottom", "top"]);

    // Within 500ms, another laser tick should not immediately shred those halves again
    const rapidRes = world.applyLaserSlice(halves[0].x, halves[0].y, 20, 0, 1150, 20);
    expect(rapidRes.slicedCount).toBe(0);
    expect(world.getDynamicBodies()).toHaveLength(2);

    // Molten heat cools as physics steps advance and vertical sweep splits a half cleanly left/right
    for (let i = 0; i < 40; i++) {
      world.step(0.02);
    }
    expect(halves[0].moltenHeat).toBeLessThan(0.6);

    const secondPass = world.applyLaserSlice(halves[0].x, halves[0].y, 0, 40, 1800, 24);
    expect(secondPass.slicedCount).toBe(1);
    expect(world.getDynamicBodies()).toHaveLength(3);
  });

  it("bounces fast upward-launched bodies off the ceiling so they stay on screen", () => {
    const world = new PhysicsWorld();
    world.setBounds(1280, 700);
    world.loadBoxes([{ x: 500, y: 20, w: 60, h: 60 }]);

    const hit = world.applyImpact(530, 50, 80, 1.5, { shatterMode: "second-hit" });
    expect(hit.unpinned).toHaveLength(1);

    const body = world.getDynamicBodies()[0];
    body.vy = -1200;

    for (let i = 0; i < 15; i++) {
      world.step(0.016);
    }

    expect(body.y - body.height * 0.5).toBeGreaterThanOrEqual(-1);
  });
});

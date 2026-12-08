export type CameraFacingMode = "user" | "environment";
export type SceneMode = "room" | "desktop";
export type ToolMode = "powers" | "hammer";

export interface Point2D {
  x: number;
  y: number;
}

export interface LandmarkPoint {
  x: number;
  y: number;
  z: number;
}

export interface DetectedBox {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

export interface ScreenAnalysisResult {
  boxes: DetectedBox[];
  floorY: number;
  isFlatScene: boolean;
}

export type ActivePower = "idle" | "charging" | "supercharging" | "laser" | "hammer";

export interface HandPose {
  palm: Point2D;
  indexTip: Point2D;
  aimTarget: Point2D;
  scale: number;
  landmarksCanvas: Point2D[];
  fingerExtended: [boolean, boolean, boolean, boolean, boolean];
  extendedCount: number;
  isLaserPose: boolean;
  isOpenPalm: boolean;
  isFist: boolean;
}

export interface BlastEvent {
  x: number;
  y: number;
  power: number; // 0.4 .. 2.0
  kind: "orb" | "super" | "punch" | "hammer" | "manual";
}

export interface LaserTick {
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
}

export interface GestureFrameOutput {
  power: ActivePower;
  chargeLevel: number; // 0 .. 1
  chargeCenter: Point2D | null;
  aimTarget: Point2D | null;
  aimVelocity: Point2D;
  hands: HandPose[];
  blasts: BlastEvent[];
  laser: LaserTick | null;
  label: string;
}

import { analyzeCanvasPanorama } from "./analyzer";
import { SoundEngine } from "./audio";
import { DestructionEngine } from "./destruction";
import { GestureEngine } from "./gestures";
import { fitDimensions, mapClientPointToCanvas } from "./layout";
import type {
  CameraFacingMode,
  GestureFrameOutput,
  SceneMode,
  ToolMode,
} from "./types";
import {
  createVisionPipeline,
  detectHands,
  detectRoomObjects,
  startCameraStream,
  type VisionPipeline,
} from "./vision";

const videoEl = document.getElementById("webcam") as HTMLVideoElement;
const screenVideoEl = document.getElementById("screen-video") as HTMLVideoElement;
const desktopFileInputEl = document.getElementById("desktop-file-input") as HTMLInputElement;
const canvasEl = document.getElementById("stage") as HTMLCanvasElement;
const ctx = canvasEl.getContext("2d")!;

const statusDotEl = document.getElementById("status-dot") as HTMLSpanElement;
const statusTextEl = document.getElementById("status-text") as HTMLParagraphElement;
const fpsValueEl = document.getElementById("fps-value") as HTMLSpanElement;
const objectsValueEl = document.getElementById("objects-value") as HTMLSpanElement;
const damageValueEl = document.getElementById("damage-value") as HTMLSpanElement;
const gestureValueEl = document.getElementById("gesture-value") as HTMLSpanElement;

const startOverlayEl = document.getElementById("start-overlay") as HTMLDivElement;
const errorBannerEl = document.getElementById("error-banner") as HTMLParagraphElement;
const countdownOverlayEl = document.getElementById("countdown-overlay") as HTMLDivElement;
const countdownNumberEl = document.getElementById("countdown-number") as HTMLSpanElement;
const countdownLabelEl = document.getElementById("countdown-label") as HTMLParagraphElement;
const helpPopoverEl = document.getElementById("help-popover") as HTMLElement;

const roomActionsEl = document.getElementById("room-actions") as HTMLDivElement;
const desktopActionsEl = document.getElementById("desktop-actions") as HTMLDivElement;
const desktopSetupCardEl = document.getElementById("desktop-setup-card") as HTMLDivElement;
const liveGestureBarEl = document.getElementById("live-gesture-bar") as HTMLDivElement;
const liveHammerBarEl = document.getElementById("live-hammer-bar") as HTMLDivElement;
const chipPalmEl = document.getElementById("chip-palm") as HTMLSpanElement;
const chipLaserEl = document.getElementById("chip-laser") as HTMLSpanElement;
const chipFistEl = document.getElementById("chip-fist") as HTMLSpanElement;

const btnStart = document.getElementById("btn-start") as HTMLButtonElement;
const btnModeRoom = document.getElementById("btn-mode-room") as HTMLButtonElement;
const btnModeDesktop = document.getElementById("btn-mode-desktop") as HTMLButtonElement;
const btnToolPowers = document.getElementById("btn-tool-powers") as HTMLButtonElement;
const btnToolHammer = document.getElementById("btn-tool-hammer") as HTMLButtonElement;
const btnCapture = document.getElementById("btn-capture") as HTMLButtonElement;
const btnCaptureDesktopDelay = document.getElementById(
  "btn-capture-desktop-delay"
) as HTMLButtonElement;
const btnCaptureDesktopNow = document.getElementById(
  "btn-capture-desktop-now"
) as HTMLButtonElement;
const btnUploadDesktop = document.getElementById("btn-upload-desktop") as HTMLButtonElement;
const btnCardDesktopDelay = document.getElementById(
  "btn-card-desktop-delay"
) as HTMLButtonElement;
const btnCardDesktopNow = document.getElementById(
  "btn-card-desktop-now"
) as HTMLButtonElement;
const btnCardDesktopUpload = document.getElementById(
  "btn-card-desktop-upload"
) as HTMLButtonElement;
const sensitivitySlider = document.getElementById("sensitivity-slider") as HTMLInputElement;
const btnEarthquake = document.getElementById("btn-earthquake") as HTMLButtonElement;
const btnRepair = document.getElementById("btn-repair") as HTMLButtonElement;
const btnOcclusion = document.getElementById("btn-occlusion") as HTMLButtonElement;
const btnSkeleton = document.getElementById("btn-skeleton") as HTMLButtonElement;
const btnAudio = document.getElementById("btn-audio") as HTMLButtonElement;
const btnSwitchCam = document.getElementById("btn-switch-cam") as HTMLButtonElement;
const btnHelp = document.getElementById("btn-help") as HTMLButtonElement;
const btnCloseHelp = document.getElementById("btn-close-help") as HTMLButtonElement;

const sound = new SoundEngine();
const gestures = new GestureEngine();
const destruction = new DestructionEngine();

let pipeline: VisionPipeline | null = null;
let sceneMode: SceneMode = "room";
let toolMode: ToolMode = "powers";
let facingMode: CameraFacingMode = "user";
let occlusionEnabled = true;
let showSkeleton = true;
let isRunning = false;
let isCapturingCountdown = false;

let lastVideoTime = -1;
let lastMpTimestamp = 0;
let lastAnimTimeMs = performance.now();

let fpsFrames = 0;
let fpsWindowStart = performance.now();

let latestGesture: GestureFrameOutput = {
  power: "idle",
  chargeLevel: 0,
  chargeCenter: null,
  aimTarget: null,
  aimVelocity: { x: 0, y: 0 },
  hands: [],
  blasts: [],
  laser: null,
  label: "Inactivo",
};

function setStatus(state: "idle" | "loading" | "ready" | "error", text: string): void {
  statusDotEl.className = "brand-dot" + (state === "idle" ? "" : ` ${state}`);
  statusTextEl.textContent = text;
}

function isMirrored(): boolean {
  return facingMode === "user";
}

function getSensitivity(): number {
  return Number(sensitivitySlider.value) / 100;
}

function syncModeUI(): void {
  const isDesktop = sceneMode === "desktop";
  const isHammer = toolMode === "hammer";

  btnModeRoom.classList.toggle("active", !isDesktop);
  btnModeDesktop.classList.toggle("active", isDesktop);
  btnToolPowers.classList.toggle("active", !isHammer);
  btnToolHammer.classList.toggle("active", isHammer);

  roomActionsEl.classList.toggle("hidden", isDesktop);
  desktopActionsEl.classList.toggle("hidden", !isDesktop);
  btnOcclusion.classList.toggle("hidden", isDesktop);

  const showDesktopCard = isRunning && isDesktop && !destruction.hasDesktopReady();
  desktopSetupCardEl.classList.toggle("hidden", !showDesktopCard);

  liveGestureBarEl.classList.toggle("hidden", !isRunning || isHammer);
  liveHammerBarEl.classList.toggle("hidden", !isRunning || !isHammer);

  if (isDesktop) {
    destruction.clearPersonMask();
  }
  objectsValueEl.textContent = String(destruction.getDetectedWidgetsCount());
  syncToggleButtons();
}

function enableRuntimeControls(enabled: boolean): void {
  btnModeRoom.disabled = !enabled;
  btnModeDesktop.disabled = !enabled;
  btnToolPowers.disabled = !enabled;
  btnToolHammer.disabled = !enabled;
  btnCapture.disabled = !enabled;
  btnCaptureDesktopDelay.disabled = !enabled;
  btnCaptureDesktopNow.disabled = !enabled;
  btnUploadDesktop.disabled = !enabled;
  sensitivitySlider.disabled = !enabled;
  btnEarthquake.disabled = !enabled;
  btnRepair.disabled = !enabled;
  btnOcclusion.disabled = !enabled || !pipeline?.imageSegmenter;
  btnSkeleton.disabled = !enabled;
  btnSwitchCam.disabled = !enabled;
}

function syncToggleButtons(): void {
  btnOcclusion.textContent = `Oclusión: ${occlusionEnabled ? "ON" : "OFF"}`;
  btnOcclusion.classList.toggle("active", occlusionEnabled);

  btnSkeleton.textContent = `Esqueleto: ${showSkeleton ? "ON" : "OFF"}`;
  btnSkeleton.classList.toggle("active", showSkeleton);

  btnAudio.textContent = `Audio: ${sound.isEnabled() ? "ON" : "OFF"}`;
  btnAudio.classList.toggle("active", sound.isEnabled());
}

function updateLiveGestureChips(gesture: GestureFrameOutput): void {
  const primary = gesture.hands[0];
  const palmActive =
    gesture.power === "charging" ||
    gesture.power === "supercharging" ||
    Boolean(primary?.isOpenPalm);
  const laserActive = gesture.power === "laser" || Boolean(primary?.isLaserPose);
  const fistActive =
    Boolean(primary?.isFist) ||
    gesture.blasts.some((b) => b.kind === "orb" || b.kind === "super" || b.kind === "punch");

  chipPalmEl.classList.toggle("active", palmActive);
  chipLaserEl.classList.toggle("active", laserActive);
  chipLaserEl.classList.toggle("laser", laserActive);
  chipFistEl.classList.toggle("active", fistActive);
  chipFistEl.classList.toggle("fist", fistActive);
}

function setToolMode(nextTool: ToolMode): void {
  toolMode = nextTool;
  gestures.reset();
  if (nextTool === "hammer") {
    sound.updateContinuous("idle", 0);
  }
  syncModeUI();
}

function runDesktopAnalysis(): number {
  if (!destruction.hasDesktopReady()) return 0;
  const result = analyzeCanvasPanorama(
    destruction.getOriginalCaptureCanvas(),
    getSensitivity()
  );
  destruction.setDetectedScene(result.boxes, result.floorY);
  objectsValueEl.textContent = String(result.boxes.length);
  return result.boxes.length;
}

function switchSceneMode(nextMode: SceneMode): void {
  sceneMode = nextMode;
  destruction.setSceneMode(nextMode);
  gestures.reset();
  damageValueEl.textContent = "0%";

  if (nextMode === "room" && videoEl.videoWidth > 0) {
    canvasEl.width = videoEl.videoWidth;
    canvasEl.height = videoEl.videoHeight;
    destruction.resize(canvasEl.width, canvasEl.height);
    setStatus("ready", "Modo Cuarto — Pulsa 'Capturar Cuarto (3s)' para fijar tu entorno");
  } else if (nextMode === "desktop") {
    const w = Math.max(1280, videoEl.videoWidth || 1280);
    const h = Math.max(720, videoEl.videoHeight || 720);
    canvasEl.width = w;
    canvasEl.height = h;
    destruction.resize(w, h);
    setStatus(
      "ready",
      "Modo Escritorio — Captura tu pantalla, sube una imagen o pega con Ctrl+V"
    );
  }

  syncModeUI();
}

function applyDesktopSource(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number
): void {
  const fitted = fitDimensions(sourceWidth, sourceHeight, 1920, 1080);
  if (sceneMode !== "desktop") {
    sceneMode = "desktop";
    destruction.setSceneMode("desktop");
  }
  canvasEl.width = fitted.width;
  canvasEl.height = fitted.height;
  destruction.resize(fitted.width, fitted.height);
  destruction.captureDesktopSource(source);

  const detectedCount = runDesktopAnalysis();
  syncModeUI();
  damageValueEl.textContent = "0%";
  sound.playBeep(880, 0.14);
  setStatus(
    "ready",
    `Captura lista (${fitted.width}×${fitted.height}) · ${detectedCount} elementos detectados`
  );
}

async function startApp(): Promise<void> {
  sound.unlock();
  errorBannerEl.classList.add("hidden");
  btnStart.disabled = true;

  const selectedScene = document.querySelector<HTMLInputElement>(
    'input[name="scene-mode"]:checked'
  );
  if (
    selectedScene &&
    (selectedScene.value === "room" || selectedScene.value === "desktop")
  ) {
    sceneMode = selectedScene.value;
    destruction.setSceneMode(sceneMode);
  }

  const selectedCam = document.querySelector<HTMLInputElement>(
    'input[name="camera-mode"]:checked'
  );
  if (
    selectedCam &&
    (selectedCam.value === "user" || selectedCam.value === "environment")
  ) {
    facingMode = selectedCam.value;
  }

  try {
    setStatus("loading", "Abriendo cámara…");
    await startCameraStream(videoEl, facingMode);

    if (sceneMode === "desktop") {
      canvasEl.width = 1280;
      canvasEl.height = 720;
    } else {
      canvasEl.width = videoEl.videoWidth || 1280;
      canvasEl.height = videoEl.videoHeight || 720;
    }
    destruction.resize(canvasEl.width, canvasEl.height);

    if (!pipeline) {
      setStatus("loading", "Cargando modelos de IA…");
      pipeline = await createVisionPipeline((msg) => setStatus("loading", msg));
    }

    if (!pipeline.imageSegmenter) {
      occlusionEnabled = false;
    }

    startOverlayEl.classList.add("hidden");
    if (!isRunning) {
      isRunning = true;
      lastAnimTimeMs = performance.now();
      requestAnimationFrame(loop);
    }
    enableRuntimeControls(true);
    syncModeUI();
    setStatus(
      "ready",
      sceneMode === "desktop"
        ? "Modo Escritorio — Captura tu pantalla, sube una imagen o pega con Ctrl+V"
        : "En vivo — Pulsa 'Capturar Cuarto (3s)' para fijar tu entorno"
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "No se pudo iniciar la cámara o la IA.";
    errorBannerEl.textContent = message;
    errorBannerEl.classList.remove("hidden");
    setStatus("error", "Error al iniciar");
  } finally {
    btnStart.disabled = false;
  }
}

async function switchCamera(): Promise<void> {
  if (!pipeline) return;
  facingMode = facingMode === "user" ? "environment" : "user";
  gestures.reset();
  destruction.clearPersonMask();
  if (sceneMode === "room") {
    destruction.repairAll();
  }
  lastVideoTime = -1;

  try {
    setStatus("loading", "Cambiando cámara…");
    await startCameraStream(videoEl, facingMode);
    if (sceneMode === "room") {
      canvasEl.width = videoEl.videoWidth || 1280;
      canvasEl.height = videoEl.videoHeight || 720;
      destruction.resize(canvasEl.width, canvasEl.height);
    }
    setStatus(
      "ready",
      `Cámara ${facingMode === "user" ? "Frontal" : "Trasera"} activa`
    );
  } catch (err) {
    setStatus(
      "error",
      err instanceof Error ? err.message : "No se pudo cambiar de cámara"
    );
  }
}

function triggerCleanRoomCountdown(): void {
  if (isCapturingCountdown || videoEl.readyState < 2) return;
  sound.unlock();
  isCapturingCountdown = true;
  btnCapture.disabled = true;
  countdownLabelEl.textContent = "Sal del cuadro para capturar tu cuarto limpio…";
  countdownOverlayEl.classList.remove("hidden");

  let remaining = 3;
  countdownNumberEl.textContent = String(remaining);
  sound.playBeep(520, 0.08);

  const timer = window.setInterval(() => {
    remaining -= 1;
    if (remaining > 0) {
      countdownNumberEl.textContent = String(remaining);
      sound.playBeep(520, 0.08);
      return;
    }

    window.clearInterval(timer);
    destruction.captureCleanRoom(videoEl, isMirrored());

    let detectedCount = 0;
    if (pipeline?.objectDetector) {
      const roomBoxes = detectRoomObjects(
        pipeline.objectDetector,
        destruction.getOriginalCaptureCanvas()
      );
      destruction.setDetectedScene(roomBoxes, canvasEl.height - 4);
      detectedCount = roomBoxes.length;
    } else {
      destruction.setDetectedScene([], canvasEl.height - 4);
    }

    objectsValueEl.textContent = String(detectedCount);
    countdownOverlayEl.classList.add("hidden");
    isCapturingCountdown = false;
    btnCapture.disabled = false;
    sound.playBeep(880, 0.14);
    setStatus(
      "ready",
      detectedCount > 0
        ? `Cuarto capturado · ${detectedCount} objetos detectados`
        : "Cuarto capturado — ¡Destruye tu entorno!"
    );
  }, 1000);
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
  screenVideoEl.srcObject = null;
}

async function captureDesktopFromDisplayMedia(delaySeconds: number): Promise<void> {
  if (isCapturingCountdown) return;
  sound.unlock();

  if (
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getDisplayMedia !== "function"
  ) {
    setStatus(
      "error",
      "Tu navegador móvil no permite capturar pantalla directo. Usa 'Subir / Ctrl+V'."
    );
    return;
  }

  let screenStream: MediaStream | null = null;
  try {
    setStatus("loading", "Elige tu pantalla o ventana a destruir…");
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });

    screenVideoEl.srcObject = screenStream;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        screenVideoEl.removeEventListener("loadedmetadata", onLoaded);
        screenVideoEl.removeEventListener("error", onError);
      };
      const onLoaded = () => {
        cleanup();
        void screenVideoEl.play().then(() => resolve(), reject);
      };
      const onError = () => {
        cleanup();
        reject(new Error("No se pudo leer la captura de pantalla."));
      };
      if (screenVideoEl.readyState >= 1) {
        onLoaded();
      } else {
        screenVideoEl.addEventListener("loadedmetadata", onLoaded);
        screenVideoEl.addEventListener("error", onError);
      }
    });

    const videoTrack = screenStream.getVideoTracks()[0];

    if (delaySeconds <= 0) {
      await new Promise((r) => window.setTimeout(r, 180));
      applyDesktopSource(
        screenVideoEl,
        screenVideoEl.videoWidth || 1280,
        screenVideoEl.videoHeight || 720
      );
      stopMediaStream(screenStream);
      return;
    }

    isCapturingCountdown = true;
    btnCaptureDesktopDelay.disabled = true;
    btnCaptureDesktopNow.disabled = true;
    countdownLabelEl.textContent =
      "Minimiza esta ventana (Win+D) para capturar tu escritorio limpio…";
    countdownOverlayEl.classList.remove("hidden");

    let remaining = delaySeconds;
    countdownNumberEl.textContent = String(remaining);
    sound.playBeep(520, 0.08);

    await new Promise<void>((resolve) => {
      let finished = false;
      const finish = (capture: boolean) => {
        if (finished) return;
        finished = true;
        window.clearInterval(timer);
        if (videoTrack) {
          videoTrack.removeEventListener("ended", onEnded);
        }
        countdownOverlayEl.classList.add("hidden");
        isCapturingCountdown = false;
        btnCaptureDesktopDelay.disabled = false;
        btnCaptureDesktopNow.disabled = false;

        if (capture && screenVideoEl.videoWidth > 0) {
          applyDesktopSource(
            screenVideoEl,
            screenVideoEl.videoWidth,
            screenVideoEl.videoHeight
          );
          try {
            window.focus();
          } catch {
            // Browser focus is best-effort
          }
        } else {
          setStatus("ready", "Captura de pantalla cancelada.");
        }
        stopMediaStream(screenStream);
        resolve();
      };

      const onEnded = () => finish(false);
      if (videoTrack) {
        videoTrack.addEventListener("ended", onEnded);
      }

      const timer = window.setInterval(() => {
        remaining -= 1;
        if (remaining > 0) {
          countdownNumberEl.textContent = String(remaining);
          sound.playBeep(520, 0.08);
          return;
        }
        finish(true);
      }, 1000);
    });
  } catch (err) {
    stopMediaStream(screenStream);
    setStatus(
      "ready",
      err instanceof Error && err.name === "NotAllowedError"
        ? "Captura cancelada. También puedes pegar una imagen con Ctrl+V."
        : "No se pudo capturar la pantalla. Prueba con 'Subir / Ctrl+V'."
    );
  }
}

function loadDesktopFromBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    applyDesktopSource(img, img.naturalWidth, img.naturalHeight);
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    setStatus("error", "No se pudo cargar esa imagen de captura.");
  };
  img.src = url;
}

function runSegmentationIfEnabled(mpTs: number): void {
  if (!pipeline?.imageSegmenter || !occlusionEnabled) return;
  if (sceneMode !== "room" || !destruction.hasCapturedRoom()) return;

  pipeline.imageSegmenter.segmentForVideo(videoEl, mpTs, (result) => {
    const masks = result.confidenceMasks;
    if (!masks || masks.length === 0) return;

    const maskIndex =
      pipeline?.personMaskIndex !== null &&
      pipeline?.personMaskIndex !== undefined &&
      pipeline.personMaskIndex < masks.length
        ? pipeline.personMaskIndex
        : masks.length > 1
          ? 1
          : 0;

    const mask = masks[maskIndex];
    const floatArr = mask.getAsFloat32Array();
    destruction.updatePersonMask(floatArr, mask.width, mask.height);
  });
}

function playBlastSound(kind: "orb" | "super" | "punch" | "hammer" | "manual", power: number): void {
  if (kind === "hammer") {
    sound.playHammerGlass(power);
  } else {
    sound.playExplosion(power, sceneMode === "desktop");
  }
}

function loop(nowMs: number): void {
  if (!isRunning) return;

  const dtSec = Math.max(0.001, Math.min(0.08, (nowMs - lastAnimTimeMs) / 1000));
  lastAnimTimeMs = nowMs;

  if (pipeline && videoEl.readyState >= 2) {
    if (
      sceneMode === "room" &&
      videoEl.videoWidth > 0 &&
      videoEl.videoWidth !== canvasEl.width
    ) {
      canvasEl.width = videoEl.videoWidth;
      canvasEl.height = videoEl.videoHeight;
      destruction.resize(canvasEl.width, canvasEl.height);
    }

    if (videoEl.currentTime !== lastVideoTime) {
      const videoDtSec =
        lastVideoTime >= 0
          ? Math.max(0.004, Math.min(0.12, videoEl.currentTime - lastVideoTime))
          : dtSec;
      lastVideoTime = videoEl.currentTime;

      const rawTs = Math.floor(nowMs);
      const mpTs = rawTs <= lastMpTimestamp ? lastMpTimestamp + 1 : rawTs;
      lastMpTimestamp = mpTs;

      const mirror = isMirrored();
      const detected = detectHands(pipeline.handLandmarker, videoEl, mpTs);
      latestGesture = gestures.update(
        detected.landmarks,
        canvasEl.width,
        canvasEl.height,
        mirror,
        nowMs,
        videoDtSec,
        detected.worldLandmarks,
        toolMode
      );

      for (const blast of latestGesture.blasts) {
        destruction.triggerBlast(
          blast.x,
          blast.y,
          blast.power,
          blast.kind,
          videoEl,
          mirror
        );
        playBlastSound(blast.kind, blast.power);
      }

      if (latestGesture.laser) {
        destruction.applyLaserBurn(
          latestGesture.laser.targetX,
          latestGesture.laser.targetY,
          videoDtSec,
          nowMs
        );
      } else {
        destruction.clearLaserTrail();
      }

      if (toolMode === "powers") {
        sound.updateContinuous(latestGesture.power as "idle" | "charging" | "supercharging" | "laser", latestGesture.chargeLevel);
      } else {
        sound.updateContinuous("idle", 0);
      }

      runSegmentationIfEnabled(mpTs);
      updateLiveGestureChips(latestGesture);

      gestureValueEl.textContent = latestGesture.label;
      objectsValueEl.textContent = String(destruction.getDetectedWidgetsCount());
      damageValueEl.textContent = `${destruction.getDamagePercent()}%`;
    }

    destruction.renderFrame(
      ctx,
      videoEl,
      isMirrored(),
      latestGesture,
      {
        occlusionEnabled,
        showSkeleton,
        toolMode,
      },
      dtSec,
      nowMs
    );
  }

  // FPS calculation
  fpsFrames += 1;
  if (nowMs - fpsWindowStart >= 500) {
    const fps = Math.round((fpsFrames * 1000) / (nowMs - fpsWindowStart));
    fpsValueEl.textContent = String(fps);
    fpsFrames = 0;
    fpsWindowStart = nowMs;
  }

  requestAnimationFrame(loop);
}

// Event Listeners
btnStart.addEventListener("click", () => {
  void startApp();
});

btnModeRoom.addEventListener("click", () => {
  if (sceneMode === "room") return;
  sound.unlock();
  switchSceneMode("room");
  sound.playBeep(620, 0.08);
});

btnModeDesktop.addEventListener("click", () => {
  if (sceneMode === "desktop") return;
  sound.unlock();
  switchSceneMode("desktop");
  sound.playBeep(620, 0.08);
});

btnToolPowers.addEventListener("click", () => {
  if (toolMode === "powers") return;
  sound.unlock();
  setToolMode("powers");
  sound.playBeep(660, 0.07);
});

btnToolHammer.addEventListener("click", () => {
  if (toolMode === "hammer") return;
  sound.unlock();
  setToolMode("hammer");
  sound.playBeep(480, 0.09);
});

btnCapture.addEventListener("click", () => {
  triggerCleanRoomCountdown();
});

btnCaptureDesktopDelay.addEventListener("click", () => {
  void captureDesktopFromDisplayMedia(3);
});

btnCaptureDesktopNow.addEventListener("click", () => {
  void captureDesktopFromDisplayMedia(0);
});

btnUploadDesktop.addEventListener("click", () => {
  sound.unlock();
  desktopFileInputEl.click();
});

btnCardDesktopDelay.addEventListener("click", () => {
  void captureDesktopFromDisplayMedia(3);
});

btnCardDesktopNow.addEventListener("click", () => {
  void captureDesktopFromDisplayMedia(0);
});

btnCardDesktopUpload.addEventListener("click", () => {
  sound.unlock();
  desktopFileInputEl.click();
});

sensitivitySlider.addEventListener("input", () => {
  if (sceneMode === "desktop" && destruction.hasDesktopReady()) {
    destruction.repairAll();
    const count = runDesktopAnalysis();
    damageValueEl.textContent = "0%";
    setStatus("ready", `Sensibilidad ajustada · ${count} elementos detectados`);
  }
});

desktopFileInputEl.addEventListener("change", () => {
  const file = desktopFileInputEl.files?.[0];
  if (file) {
    loadDesktopFromBlob(file);
  }
  desktopFileInputEl.value = "";
});

// Paste screenshot with Ctrl+V anywhere
window.addEventListener("paste", (ev) => {
  if (!isRunning) return;
  const items = ev.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      const blob = item.getAsFile();
      if (blob) {
        sound.unlock();
        loadDesktopFromBlob(blob);
        ev.preventDefault();
        return;
      }
    }
  }
});

btnEarthquake.addEventListener("click", () => {
  sound.unlock();
  const dropped = destruction.triggerEarthquake();
  if (dropped > 0) {
    sound.playExplosion(1.4, sceneMode === "desktop");
    damageValueEl.textContent = `${destruction.getDamagePercent()}%`;
    setStatus("ready", `¡Terremoto! ${dropped} elementos cayeron`);
  } else {
    sound.playBeep(320, 0.08);
  }
});

btnRepair.addEventListener("click", () => {
  sound.unlock();
  destruction.repairAll();
  objectsValueEl.textContent = String(destruction.getDetectedWidgetsCount());
  damageValueEl.textContent = "0%";
  sound.playBeep(440, 0.08);
});

btnOcclusion.addEventListener("click", () => {
  occlusionEnabled = !occlusionEnabled;
  if (!occlusionEnabled) {
    destruction.clearPersonMask();
  }
  syncToggleButtons();
});

btnSkeleton.addEventListener("click", () => {
  showSkeleton = !showSkeleton;
  syncToggleButtons();
});

btnAudio.addEventListener("click", () => {
  sound.unlock();
  sound.setEnabled(!sound.isEnabled());
  syncToggleButtons();
});

btnSwitchCam.addEventListener("click", () => {
  void switchCamera();
});

btnHelp.addEventListener("click", () => {
  helpPopoverEl.classList.toggle("hidden");
});

btnCloseHelp.addEventListener("click", () => {
  helpPopoverEl.classList.add("hidden");
});

// Direct click/tap on stage triggers hammer strike or test blast at that spot
canvasEl.addEventListener("pointerdown", (ev) => {
  if (!isRunning || videoEl.readyState < 2 || isCapturingCountdown) return;
  sound.unlock();
  const pt = mapClientPointToCanvas(
    ev.clientX,
    ev.clientY,
    canvasEl.getBoundingClientRect(),
    canvasEl.width,
    canvasEl.height
  );
  const kind = toolMode === "hammer" ? "hammer" : "manual";
  const power = toolMode === "hammer" ? 1.2 : 1.05;
  destruction.triggerBlast(pt.x, pt.y, power, kind, videoEl, isMirrored());
  playBlastSound(kind, power);
  objectsValueEl.textContent = String(destruction.getDetectedWidgetsCount());
  damageValueEl.textContent = `${destruction.getDamagePercent()}%`;
});

syncModeUI();

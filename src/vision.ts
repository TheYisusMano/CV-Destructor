import {
  FilesetResolver,
  HandLandmarker,
  ImageSegmenter,
  ObjectDetector,
} from "@mediapipe/tasks-vision";
import type { CameraFacingMode, DetectedBox, LandmarkPoint } from "./types";

export interface VisionPipeline {
  handLandmarker: HandLandmarker;
  imageSegmenter: ImageSegmenter | null;
  objectDetector: ObjectDetector | null;
  personMaskIndex: number | null;
}

export async function createVisionPipeline(
  onProgress?: (message: string) => void
): Promise<VisionPipeline> {
  onProgress?.("Cargando runtime WebAssembly…");
  const wasmFileset = await FilesetResolver.forVisionTasks("/wasm");

  onProgress?.("Inicializando detector de manos…");
  const handLandmarker = await createHandLandmarkerWithFallback(wasmFileset);

  let imageSegmenter: ImageSegmenter | null = null;
  let personMaskIndex: number | null = null;

  try {
    onProgress?.("Cargando segmentador de entorno…");
    imageSegmenter = await createSegmenterWithFallback(wasmFileset);
    const labels = imageSegmenter.getLabels();
    const found = labels.findIndex(
      (label) =>
        label.toLowerCase().includes("person") ||
        label.toLowerCase().includes("selfie")
    );
    personMaskIndex = found >= 0 ? found : null;
  } catch (err) {
    console.warn("ImageSegmenter no disponible; se usará modo sin oclusión:", err);
  }

  let objectDetector: ObjectDetector | null = null;
  try {
    onProgress?.("Cargando detector de objetos…");
    objectDetector = await createObjectDetectorWithFallback(wasmFileset);
  } catch (err) {
    console.warn("ObjectDetector no disponible:", err);
  }

  return {
    handLandmarker,
    imageSegmenter,
    objectDetector,
    personMaskIndex,
  };
}

async function createHandLandmarkerWithFallback(
  wasmFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>
): Promise<HandLandmarker> {
  const common = {
    runningMode: "VIDEO" as const,
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.45,
    minTrackingConfidence: 0.45,
  };

  try {
    return await HandLandmarker.createFromOptions(wasmFileset, {
      baseOptions: {
        modelAssetPath: "/models/hand_landmarker.task",
        delegate: "GPU",
      },
      ...common,
    });
  } catch {
    return await HandLandmarker.createFromOptions(wasmFileset, {
      baseOptions: {
        modelAssetPath: "/models/hand_landmarker.task",
        delegate: "CPU",
      },
      ...common,
    });
  }
}

async function createSegmenterWithFallback(
  wasmFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>
): Promise<ImageSegmenter> {
  const common = {
    runningMode: "VIDEO" as const,
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  };

  try {
    return await ImageSegmenter.createFromOptions(wasmFileset, {
      baseOptions: {
        modelAssetPath: "/models/selfie_segmenter.tflite",
        delegate: "GPU",
      },
      ...common,
    });
  } catch {
    return await ImageSegmenter.createFromOptions(wasmFileset, {
      baseOptions: {
        modelAssetPath: "/models/selfie_segmenter.tflite",
        delegate: "CPU",
      },
      ...common,
    });
  }
}

async function createObjectDetectorWithFallback(
  wasmFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>
): Promise<ObjectDetector> {
  const common = {
    runningMode: "IMAGE" as const,
    scoreThreshold: 0.36,
    maxResults: 20,
  };

  try {
    return await ObjectDetector.createFromOptions(wasmFileset, {
      baseOptions: {
        modelAssetPath: "/models/efficientdet_lite0.tflite",
        delegate: "GPU",
      },
      ...common,
    });
  } catch {
    return await ObjectDetector.createFromOptions(wasmFileset, {
      baseOptions: {
        modelAssetPath: "/models/efficientdet_lite0.tflite",
        delegate: "CPU",
      },
      ...common,
    });
  }
}

export async function startCameraStream(
  video: HTMLVideoElement,
  facingMode: CameraFacingMode
): Promise<MediaStream> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error(
      "Tu navegador bloqueó la cámara. Si estás desde el teléfono por Wi-Fi, inicia el servidor con `npm run dev:https` para usar HTTPS."
    );
  }

  stopCameraStream(video);

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 60 },
    },
  });

  video.srcObject = stream;
  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      void video.play().then(() => resolve(), reject);
    };
    const onError = () => {
      cleanup();
      reject(new Error("No se pudo iniciar la reproducción de la cámara."));
    };
    const cleanup = () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onError);
    };

    if (video.readyState >= 1) {
      onLoaded();
    } else {
      video.addEventListener("loadedmetadata", onLoaded);
      video.addEventListener("error", onError);
    }
  });

  return stream;
}

export function stopCameraStream(video: HTMLVideoElement): void {
  const existing = video.srcObject as MediaStream | null;
  if (existing) {
    for (const track of existing.getTracks()) {
      track.stop();
    }
    video.srcObject = null;
  }
}

export interface DetectedHandsResult {
  landmarks: LandmarkPoint[][];
  worldLandmarks: LandmarkPoint[][];
}

export function detectHands(
  handLandmarker: HandLandmarker,
  video: HTMLVideoElement,
  timestampMs: number
): DetectedHandsResult {
  const res = handLandmarker.detectForVideo(video, timestampMs);
  return {
    landmarks: res.landmarks ?? [],
    worldLandmarks: res.worldLandmarks ?? [],
  };
}

export function detectRoomObjects(
  objectDetector: ObjectDetector,
  canvas: HTMLCanvasElement
): DetectedBox[] {
  const res = objectDetector.detect(canvas);
  const boxes: DetectedBox[] = [];
  for (const det of res.detections ?? []) {
    const bb = det.boundingBox;
    if (!bb) continue;
    const label = det.categories?.[0]?.categoryName ?? "objeto";
    if (label.toLowerCase() === "person") continue;
    if (bb.width < 28 || bb.height < 28) continue;
    if (bb.width > canvas.width * 0.9 && bb.height > canvas.height * 0.9) continue;
    boxes.push({
      x: Math.max(0, Math.round(bb.originX)),
      y: Math.max(0, Math.round(bb.originY)),
      w: Math.min(canvas.width, Math.round(bb.width)),
      h: Math.min(canvas.height, Math.round(bb.height)),
      label,
    });
  }
  return boxes;
}

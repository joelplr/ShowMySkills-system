let detectorPromise = null;

async function getFaceDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const { FilesetResolver, FaceDetector } = await import("@mediapipe/tasks-vision");
      const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm"
      );
      return FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
        },
        runningMode: "IMAGE",
        minDetectionConfidence: 0.5,
      });
    })().catch((err) => {
      detectorPromise = null;
      throw err;
    });
  }
  return detectorPromise;
}

function loadImageElement(source) {
  return new Promise((resolve, reject) => {
    if (typeof Image === "undefined") {
      reject(new Error("Image API is unavailable"));
      return;
    }
    const img = new Image();
    const isBlob = typeof Blob !== "undefined" && source instanceof Blob;
    const objectUrl = isBlob ? URL.createObjectURL(source) : null;
    if (!isBlob) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    img.src = objectUrl || String(source);
  });
}

/**
 * Detect whether an image (File/Blob or URL) contains a human face using MediaPipe FaceDetector.
 * Returns { isHuman: boolean, checked: boolean }.
 */
export async function detectHumanFaceInImage(source) {
  if (!source || typeof window === "undefined") {
    return { isHuman: false, checked: false };
  }
  try {
    const [detector, img] = await Promise.all([
      getFaceDetector(),
      loadImageElement(source),
    ]);
    const result = detector.detect(img);
    const detections = Array.isArray(result?.detections) ? result.detections : [];
    return { isHuman: detections.length > 0, checked: true };
  } catch (err) {
    console.warn("Human face detection check failed:", err);
    return { isHuman: false, checked: false };
  }
}

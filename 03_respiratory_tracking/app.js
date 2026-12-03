const video = document.querySelector("#camera");
const overlay = document.querySelector("#overlay");
const chart = document.querySelector("#chart");
const cameraButton = document.querySelector("#camera-button");
const roiButton = document.querySelector("#roi-button");
const manualRoiButton = document.querySelector("#manual-roi-button");
const methodSelect = document.querySelector("#method-select");
const preprocessSelect = document.querySelector("#preprocess-select");
const cameraMessage = document.querySelector("#camera-message");
const cameraStatus = document.querySelector("#camera-status");
const placeholder = document.querySelector("#camera-placeholder");
const roiHint = document.querySelector("#roi-hint");
const chartEmpty = document.querySelector("#chart-empty");
const rateValue = document.querySelector("#rate-value");
const rateStatus = document.querySelector("#rate-status");
const durationValue = document.querySelector("#duration-value");
const trackingQuality = document.querySelector("#tracking-quality");
const methodTag = document.querySelector("#method-tag");
const methodDescription = document.querySelector("#method-description");
const overlayContext = overlay.getContext("2d");
const chartContext = chart.getContext("2d");

const WINDOW_SECONDS = 30;
const SAMPLE_INTERVAL_MS = 100;
const MEDIAPIPE_VERSION = "0.10.35";
const VISION_MODULE_URLS = [
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`,
  `https://unpkg.com/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`,
];
const signalSamples = [];
const ratePeaks = [];
let mediaStream = null;
let visionModule = null;
let visionInitialization = null;
let visionWasmBase = null;
let visionFileset = null;
let visionFilesetInitialization = null;
let poseLandmarker = null;
let poseInitialization = null;
let poseLoadError = null;
let faceDetector = null;
let faceDetectorInitialization = null;
let samplingTimer = null;
let startedAt = 0;
let lastPoseTimestamp = 0;
let lastSampleAt = 0;
let previousFrame = null;
let roi = null;
let anchors = [];
let selectionStart = null;
let isSelecting = false;
let classicLosses = 0;
let isAutoScanning = false;
let autoScanStartedAt = 0;
let lastFaceDetectionAt = 0;
let smoothedValue = null;
let baselineValue = null;
let lastPeakAt = 0;
let isSampling = false;

function setMessage(message, isError = false) {
  cameraMessage.textContent = message;
  cameraMessage.classList.toggle("is-error", isError);
}

function getDisplayTransform() {
  const width = overlay.clientWidth;
  const height = overlay.clientHeight;
  const sourceWidth = video.videoWidth || width;
  const sourceHeight = video.videoHeight || height;
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  return {
    scale,
    x: (width - sourceWidth * scale) / 2,
    y: (height - sourceHeight * scale) / 2,
    width: sourceWidth,
    height: sourceHeight,
  };
}

function resizeCanvases() {
  const pixelRatio = window.devicePixelRatio || 1;
  for (const canvas of [overlay, chart]) {
    const bounds = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
    canvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
    const context = canvas.getContext("2d");
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }
  drawOverlay();
  drawChart();
}

function drawOverlay(points = []) {
  const width = overlay.clientWidth;
  const height = overlay.clientHeight;
  overlayContext.clearRect(0, 0, width, height);
  const transform = getDisplayTransform();
  if (roi && methodSelect.value === "classic") {
    overlayContext.strokeStyle = "#83e0aa";
    overlayContext.lineWidth = 2;
    overlayContext.setLineDash([6, 4]);
    overlayContext.strokeRect(
      transform.x + roi.x * transform.scale,
      transform.y + roi.y * transform.scale,
      roi.width * transform.scale,
      roi.height * transform.scale,
    );
    overlayContext.setLineDash([]);
  }
  for (const point of points) {
    const x = transform.x + point.x * transform.scale;
    const y = transform.y + point.y * transform.scale;
    overlayContext.beginPath();
    overlayContext.arc(x, y, 4, 0, Math.PI * 2);
    overlayContext.fillStyle = "#a9f2c5";
    overlayContext.fill();
    overlayContext.strokeStyle = "#163d2f";
    overlayContext.lineWidth = 1.5;
    overlayContext.stroke();
  }
  if (isSelecting && selectionStart) {
    const current = getVideoPointFromEvent(selectionStart.event);
    const latest = selectionStart.latest || current;
    overlayContext.strokeStyle = "#fff";
    overlayContext.lineWidth = 1;
    overlayContext.setLineDash([5, 4]);
    overlayContext.strokeRect(
      transform.x + Math.min(selectionStart.x, latest.x) * transform.scale,
      transform.y + Math.min(selectionStart.y, latest.y) * transform.scale,
      Math.abs(latest.x - selectionStart.x) * transform.scale,
      Math.abs(latest.y - selectionStart.y) * transform.scale,
    );
    overlayContext.setLineDash([]);
  }
}

function getVideoPointFromEvent(event) {
  const bounds = overlay.getBoundingClientRect();
  const transform = getDisplayTransform();
  return {
    x: Math.max(0, Math.min(transform.width, (event.clientX - bounds.left - transform.x) / transform.scale)),
    y: Math.max(0, Math.min(transform.height, (event.clientY - bounds.top - transform.y) / transform.scale)),
  };
}

function resetMeasurement() {
  signalSamples.length = 0;
  ratePeaks.length = 0;
  smoothedValue = null;
  baselineValue = null;
  lastPeakAt = 0;
  previousFrame = null;
  anchors = [];
  classicLosses = 0;
  lastSampleAt = 0;
  drawChart();
  updateRate();
  trackingQuality.textContent = "—";
}

async function enableCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setMessage("Browser ini tidak mendukung kamera. Buka halaman melalui HTTPS atau localhost.", true);
    return;
  }
  cameraButton.disabled = true;
  cameraButton.textContent = "Meminta izin…";
  setMessage("Menunggu izin kamera dari browser.");
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    for (const track of mediaStream.getVideoTracks()) {
      track.addEventListener("ended", () => {
        if (!mediaStream) return;
        stopCamera();
        setMessage("Koneksi kamera terputus. Sambungkan kembali untuk melanjutkan.", true);
      }, { once: true });
    }
    video.srcObject = mediaStream;
    await video.play();
    placeholder.hidden = true;
    cameraStatus.classList.add("is-live");
    cameraStatus.innerHTML = "<span></span> LIVE";
    cameraButton.textContent = "Matikan kamera";
    cameraButton.disabled = false;
    roiButton.disabled = methodSelect.value !== "classic";
    manualRoiButton.disabled = methodSelect.value !== "classic";
    startedAt = Date.now();
    setMessage(methodSelect.value === "classic"
      ? "Pindai wajah untuk memperkirakan ROI bahu, atau atur ROI secara manual."
      : "Pose tracking aktif. Pastikan kedua bahu terlihat.");
    resetMeasurement();
    resizeCanvases();
    samplingTimer = window.setInterval(sampleFrame, SAMPLE_INTERVAL_MS);
    if (methodSelect.value === "pose") {
      ensurePoseLandmarker().then(() => {
        if (mediaStream && methodSelect.value === "pose") {
          setMessage("Pose tracking aktif. Pastikan kedua bahu terlihat.");
        }
      }).catch(() => {});
    }
  } catch (error) {
    cameraButton.textContent = "Aktifkan kamera";
    cameraButton.disabled = false;
    const reason = error.name === "NotAllowedError"
      ? "Izin kamera ditolak. Izinkan kamera melalui pengaturan situs browser."
      : error.name === "NotFoundError"
        ? "Kamera tidak ditemukan. Sambungkan kamera lalu coba lagi."
        : `Kamera gagal diaktifkan: ${error.message || "kesalahan tidak diketahui"}`;
    if (mediaStream) stopCamera();
    setMessage(reason, true);
  }
}

function stopCamera() {
  if (samplingTimer) window.clearInterval(samplingTimer);
  samplingTimer = null;
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) track.stop();
  }
  mediaStream = null;
  video.srcObject = null;
  placeholder.hidden = false;
  cameraStatus.classList.remove("is-live");
  cameraStatus.innerHTML = "<span></span> BELUM AKTIF";
  cameraButton.textContent = "Aktifkan kamera";
  cameraButton.disabled = false;
  roiButton.disabled = true;
  manualRoiButton.disabled = true;
  isAutoScanning = false;
  rateValue.textContent = "—";
  rateStatus.textContent = "Kamera dihentikan";
  trackingQuality.textContent = "—";
  durationValue.textContent = "00:00";
  setMessage("Kamera berhenti. Video tidak disimpan.");
  resetMeasurement();
  drawOverlay();
}

function ensureVisionModule() {
  if (visionModule) return Promise.resolve(visionModule);
  if (!visionInitialization) {
    visionInitialization = (async () => {
      let lastError;
      for (const url of VISION_MODULE_URLS) {
        try {
          visionModule = await import(url);
          visionWasmBase = url.replace(/\/vision_bundle\.mjs$/, "/wasm");
          return visionModule;
        } catch (error) {
          lastError = error;
        }
      }
      throw new Error(`Library MediaPipe gagal dimuat dari CDN: ${lastError.message}`);
    })().catch((error) => {
      visionInitialization = null;
      throw error;
    });
  }
  return visionInitialization;
}

function ensureVisionFileset() {
  if (visionFileset) return Promise.resolve(visionFileset);
  if (!visionFilesetInitialization) {
    visionFilesetInitialization = ensureVisionModule()
      .then((vision) => vision.FilesetResolver.forVisionTasks(
        visionWasmBase,
      ))
      .then((fileset) => {
        visionFileset = fileset;
        return fileset;
      })
      .catch((error) => {
        visionFilesetInitialization = null;
        throw error;
      });
  }
  return visionFilesetInitialization;
}

function ensureFaceDetector() {
  if (faceDetector) return Promise.resolve(faceDetector);
  if (!faceDetectorInitialization) {
    faceDetectorInitialization = (async () => {
      setMessage("Memuat detektor wajah untuk memperkirakan posisi bahu…");
      const vision = await ensureVisionModule();
      const fileset = await ensureVisionFileset();
      faceDetector = await vision.FaceDetector.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
        },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.5,
      });
      return faceDetector;
    })().catch((error) => {
      faceDetectorInitialization = null;
      throw new Error(`Detektor wajah gagal dimuat: ${error.message}. Coba muat ulang halaman atau atur ROI manual.`);
    });
  }
  return faceDetectorInitialization;
}

function ensurePoseLandmarker() {
  if (poseLandmarker) return Promise.resolve(poseLandmarker);
  if (poseLoadError) return Promise.reject(poseLoadError);
  if (!poseInitialization) {
    setMessage("Memuat model pose. Koneksi internet diperlukan.");
    poseInitialization = (async () => {
      const vision = await ensureVisionModule();
      const fileset = await ensureVisionFileset();
      poseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
        },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      poseLoadError = null;
      return poseLandmarker;
    })().catch((error) => {
      poseInitialization = null;
      poseLoadError = new Error(`${error.message}. Pastikan CDN dan storage.googleapis.com dapat diakses.`);
      setMessage(poseLoadError.message, true);
      throw poseLoadError;
    });
  }
  return poseInitialization;
}

function estimateShoulderRoi(faceBox, frameWidth, frameHeight) {
  const width = Math.min(frameWidth, faceBox.width * 2.8);
  const height = Math.min(frameHeight, faceBox.height * 1.5);
  const centerX = faceBox.originX + faceBox.width / 2;
  const x = Math.max(0, Math.min(frameWidth - width, centerX - width / 2));
  const y = Math.max(0, Math.min(
    frameHeight - height,
    faceBox.originY + faceBox.height * 1.12,
  ));
  return { x, y, width, height };
}

async function scanShoulders(now) {
  if (!isAutoScanning || methodSelect.value !== "classic") return;
  const elapsed = Date.now() - autoScanStartedAt;
  if (elapsed > 15000) {
    isAutoScanning = false;
    trackingQuality.textContent = "Wajah tidak ditemukan";
    setMessage("Wajah belum terdeteksi. Atur ROI bahu secara manual atau posisikan wajah menghadap kamera.");
    return;
  }
  if (now - lastFaceDetectionAt < 500) return;
  lastFaceDetectionAt = now;
  const detector = await ensureFaceDetector();
  if (!isAutoScanning || methodSelect.value !== "classic") return;
  const timestamp = Math.max(now, lastPoseTimestamp + 1);
  lastPoseTimestamp = timestamp;
  const result = detector.detectForVideo(video, timestamp);
  const candidates = result.detections
    .filter((detection) => detection.boundingBox && (detection.categories?.[0]?.score ?? 0) >= 0.5)
    .sort((left, right) => (right.categories?.[0]?.score ?? 0) - (left.categories?.[0]?.score ?? 0));
  if (!candidates.length) {
    trackingQuality.textContent = "Mencari wajah…";
    return;
  }
  roi = estimateShoulderRoi(
    candidates[0].boundingBox,
    video.videoWidth,
    video.videoHeight,
  );
  isAutoScanning = false;
  anchors = [];
  previousFrame = null;
  roiButton.textContent = "Scan ulang bahu";
  manualRoiButton.textContent = "Sesuaikan ROI";
  trackingQuality.textContent = "ROI otomatis";
  setMessage("ROI bahu diperkirakan dari posisi wajah. Periksa kotak dan sesuaikan jika perlu.");
  drawOverlay();
}

function makeGrayscaleFrame() {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(video, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let index = 0, pixel = 0; index < gray.length; index += 1, pixel += 4) {
    gray[index] = (pixels[pixel] * 77 + pixels[pixel + 1] * 150 + pixels[pixel + 2] * 29) >> 8;
  }
  return { gray, width, height };
}

function initializeAnchors(frame) {
  if (!roi) return [];
  const columns = 4;
  const rows = 3;
  const points = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = roi.x + roi.width * (column + 0.5) / columns;
      const y = roi.y + roi.height * (row + 0.5) / rows;
      if (x >= 4 && y >= 4 && x < frame.width - 4 && y < frame.height - 4) points.push({ x, y });
    }
  }
  return points;
}

function blockError(previous, current, x, y, dx, dy) {
  const radius = 3;
  if (x - radius < 0 || y - radius < 0 ||
      x + radius >= previous.width || y + radius >= previous.height ||
      x + dx - radius < 0 || y + dy - radius < 0 ||
      x + dx + radius >= current.width || y + dy + radius >= current.height) {
    return Infinity;
  }
  let total = 0;
  let count = 0;
  for (let offsetY = -radius; offsetY <= radius; offsetY += 2) {
    for (let offsetX = -radius; offsetX <= radius; offsetX += 2) {
      const oldX = Math.round(x + offsetX);
      const oldY = Math.round(y + offsetY);
      const newX = oldX + dx;
      const newY = oldY + dy;
      const oldPixel = previous.gray[oldY * previous.width + oldX];
      const newPixel = current.gray[newY * current.width + newX];
      total += Math.abs(oldPixel - newPixel);
      count += 1;
    }
  }
  return count ? total / count : Infinity;
}

function trackClassic(frame) {
  if (!roi) {
    trackingQuality.textContent = "Pilih ROI";
    return null;
  }
  if (!previousFrame || anchors.length === 0) {
    anchors = initializeAnchors(frame);
    previousFrame = frame;
    trackingQuality.textContent = anchors.length ? "Mencari…" : "ROI terlalu kecil";
    return null;
  }

  const nextAnchors = [];
  const movements = [];
  for (const anchor of anchors) {
    let bestError = Infinity;
    let bestX = anchor.x;
    let bestY = anchor.y;
    for (let dy = -9; dy <= 9; dy += 1) {
      for (let dx = -9; dx <= 9; dx += 1) {
        const error = blockError(previousFrame, frame, anchor.x, anchor.y, dx, dy);
        if (error < bestError) {
          bestError = error;
          bestX = anchor.x + dx;
          bestY = anchor.y + dy;
        }
      }
    }
    if (bestError < 32 && bestX >= roi.x && bestX <= roi.x + roi.width &&
        bestY >= roi.y && bestY <= roi.y + roi.height) {
      nextAnchors.push({ x: bestX, y: bestY });
      movements.push(bestY - anchor.y);
    }
  }
  previousFrame = frame;
  const quality = nextAnchors.length / Math.max(anchors.length, 1);
  anchors = nextAnchors.length >= 3 ? nextAnchors : initializeAnchors(frame);
  if (quality < 0.35) classicLosses += 1;
  else classicLosses = 0;
  if (classicLosses > 5) {
    previousFrame = null;
    trackingQuality.textContent = "Tracking hilang";
    return null;
  }
  trackingQuality.textContent = `${Math.round(quality * 100)}%`;
  if (movements.length < 3) return null;
  const centerY = anchors.reduce((sum, point) => sum + point.y, 0) / anchors.length;
  return {
    y: centerY,
    width: roi.width,
    points: anchors,
    valid: quality >= 0.35,
  };
}

async function trackPose() {
  if (poseLoadError) {
    trackingQuality.textContent = "Model gagal";
    return null;
  }
  if (!poseLandmarker) await ensurePoseLandmarker();
  const timestamp = Math.max(performance.now(), lastPoseTimestamp + 1);
  lastPoseTimestamp = timestamp;
  const result = poseLandmarker.detectForVideo(video, timestamp);
  const landmarks = result.landmarks?.[0];
  if (!landmarks) {
    trackingQuality.textContent = "Tidak terdeteksi";
    return null;
  }
  const left = landmarks[11];
  const right = landmarks[12];
  const minVisibility = Math.min(left.visibility ?? 1, right.visibility ?? 1);
  if (minVisibility < 0.4) {
    trackingQuality.textContent = "Bahu tertutup";
    return null;
  }
  const points = [left, right].map((landmark) => ({
    x: landmark.x * video.videoWidth,
    y: landmark.y * video.videoHeight,
  }));
  trackingQuality.textContent = `${Math.round(minVisibility * 100)}%`;
  return {
    y: (points[0].y + points[1].y) / 2,
    width: Math.abs(points[1].x - points[0].x),
    points,
    valid: true,
  };
}

async function sampleFrame() {
  if (isSampling || !mediaStream || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
  const now = performance.now();
  if (now - lastSampleAt < SAMPLE_INTERVAL_MS * 0.8) return;
  lastSampleAt = now;
  isSampling = true;
  let observation = null;
  try {
    if (methodSelect.value === "pose") {
      observation = await trackPose();
    } else if (isAutoScanning) {
      await scanShoulders(now);
    } else {
      const frame = makeGrayscaleFrame();
      if (frame) observation = trackClassic(frame);
    }
  } catch (error) {
    if (isAutoScanning) {
      isAutoScanning = false;
      roiButton.textContent = roi ? "Scan ulang bahu" : "Scan bahu otomatis";
      trackingQuality.textContent = "Detektor gagal";
      setMessage(error.message, true);
    } else {
      setMessage(`Tracking gagal: ${error.message}`, true);
    }
  } finally {
    isSampling = false;
  }

  if (!observation) {
    drawOverlay();
    const elapsed = (Date.now() - startedAt) / 1000;
    durationValue.textContent = formatDuration(elapsed);
    drawChart();
    updateRate();
    return;
  }
  const points = observation?.points || [];
  drawOverlay(points);
  const elapsed = (Date.now() - startedAt) / 1000;
  durationValue.textContent = formatDuration(elapsed);
  if (!observation?.valid) {
    drawChart();
    updateRate();
    return;
  }
  const verticalPosition = preprocessSelect.value === "normalized"
    ? observation.y / Math.max(observation.width, 1)
    : observation.y;
  addSignalSample(now / 1000, -verticalPosition);
}

function addSignalSample(time, rawValue) {
  if (smoothedValue === null) {
    smoothedValue = rawValue;
    baselineValue = rawValue;
  } else {
    smoothedValue += 0.25 * (rawValue - smoothedValue);
    const elapsed = Math.max(0.1, time - signalSamples[signalSamples.length - 1].time);
    const baselineAlpha = Math.min(1, elapsed / 8);
    baselineValue += baselineAlpha * (smoothedValue - baselineValue);
  }
  const value = smoothedValue - baselineValue;
  signalSamples.push({ time, value });
  while (signalSamples.length && time - signalSamples[0].time > WINDOW_SECONDS) signalSamples.shift();
  detectBreaths(time);
  drawChart();
  updateRate();
}

function detectBreaths(time) {
  const recent = signalSamples.filter((sample) => time - sample.time <= 12);
  if (recent.length < 10) return;
  const values = recent.map((sample) => sample.value);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const threshold = Math.sqrt(variance) * 0.25;
  const current = signalSamples[signalSamples.length - 2];
  const next = signalSamples[signalSamples.length - 1];
  const prior = signalSamples[signalSamples.length - 3];
  if (prior && current && next && current.value > prior.value && current.value >= next.value &&
      current.value > threshold && current.time - lastPeakAt >= 1.5) {
    lastPeakAt = current.time;
    ratePeaks.push(current.time);
    while (ratePeaks.length && time - ratePeaks[0] > 45) ratePeaks.shift();
  }
}

function updateRate() {
  const duration = signalSamples.length
    ? signalSamples[signalSamples.length - 1].time - signalSamples[0].time
    : 0;
  const latestSampleTime = signalSamples.length
    ? signalSamples[signalSamples.length - 1].time
    : 0;
  if (mediaStream && latestSampleTime && performance.now() / 1000 - latestSampleTime > 2) {
    rateValue.textContent = "—";
    rateStatus.textContent = "Menunggu sinyal tracking yang stabil";
    return;
  }
  if (duration < 15) {
    rateValue.textContent = "—";
    rateStatus.textContent = !mediaStream
      ? "Aktifkan kamera untuk memulai"
      : signalSamples.length
        ? `Mengumpulkan data (${Math.max(0, Math.floor(duration))}/15 dtk)`
        : "Menunggu data tracking yang valid";
    return;
  }
  const recentPeaks = ratePeaks.filter((peak) => peak >= performance.now() / 1000 - 45);
  if (recentPeaks.length < 2) {
    rateValue.textContent = "—";
    rateStatus.textContent = "Menunggu pola napas yang stabil";
    return;
  }
  const intervals = [];
  for (let index = 1; index < recentPeaks.length; index += 1) {
    const interval = recentPeaks[index] - recentPeaks[index - 1];
    if (interval >= 1.5 && interval <= 10) intervals.push(interval);
  }
  if (!intervals.length) {
    rateValue.textContent = "—";
    rateStatus.textContent = "Menunggu pola napas yang stabil";
    return;
  }
  intervals.sort((a, b) => a - b);
  const median = intervals[Math.floor(intervals.length / 2)];
  rateValue.textContent = String(Math.round(60 / median));
  rateStatus.textContent = "Estimasi dari puncak sinyal";
}

function drawChart() {
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  chartContext.clearRect(0, 0, width, height);
  const left = 34;
  const right = width - 8;
  const top = 8;
  const bottom = height - 19;
  const plotWidth = right - left;
  const plotHeight = bottom - top;
  chartEmpty.hidden = signalSamples.length > 1;
  chartContext.font = '9px "DM Mono", monospace';
  chartContext.textBaseline = "middle";
  chartContext.strokeStyle = "#edf0eb";
  chartContext.lineWidth = 1;
  chartContext.fillStyle = "#9aa39d";
  for (let index = 0; index < 3; index += 1) {
    const y = top + plotHeight * index / 2;
    chartContext.beginPath();
    chartContext.moveTo(left, y);
    chartContext.lineTo(right, y);
    chartContext.stroke();
    chartContext.fillText(index === 0 ? "+A" : index === 1 ? "0" : "−A", 3, y);
  }
  if (signalSamples.length < 2) return;
  const values = signalSamples.map((sample) => sample.value);
  const maximum = Math.max(...values.map(Math.abs), 0.00001);
  const range = maximum * 1.15;
  const latest = signalSamples[signalSamples.length - 1].time;
  chartContext.beginPath();
  signalSamples.forEach((sample, index) => {
    const x = right - ((latest - sample.time) / WINDOW_SECONDS) * plotWidth;
    const y = top + plotHeight / 2 - (sample.value / range) * (plotHeight / 2);
    if (index === 0) chartContext.moveTo(x, y);
    else chartContext.lineTo(x, y);
  });
  chartContext.strokeStyle = "#398967";
  chartContext.lineWidth = 2;
  chartContext.lineJoin = "round";
  chartContext.stroke();
}

function formatDuration(seconds) {
  const total = Math.floor(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function updateMethodDescription() {
  const isPose = methodSelect.value === "pose";
  isAutoScanning = false;
  methodTag.textContent = isPose ? "POSE" : "KLASIK";
  methodDescription.textContent = isPose
    ? "Landmark bahu kiri/kanan (11 & 12) dari MediaPipe Pose."
    : "Deteksi wajah memperkirakan ROI bahu; gerak dilacak dengan block matching, tanpa model pose.";
  roiButton.disabled = !mediaStream || isPose;
  manualRoiButton.disabled = !mediaStream || isPose;
  roiButton.textContent = isPose ? "ROI tidak diperlukan" : roi ? "Scan ulang bahu" : "Scan bahu otomatis";
  manualRoiButton.textContent = roi ? "Sesuaikan ROI" : "Atur ROI manual";
  resetMeasurement();
  if (mediaStream) {
    setMessage(isPose
      ? "Menyiapkan pose tracking. Model pose memerlukan koneksi internet."
      : "Pindai wajah untuk memperkirakan ROI bahu, atau atur ROI secara manual.");
    if (isPose) {
      poseLoadError = null;
      ensurePoseLandmarker().then(() => {
        if (mediaStream && methodSelect.value === "pose") {
          setMessage("Pose tracking aktif. Pastikan kedua bahu terlihat.");
        }
      })
        .catch(() => {});
    }
  }
  drawOverlay();
}

cameraButton.addEventListener("click", () => {
  if (mediaStream) stopCamera();
  else enableCamera();
});

roiButton.addEventListener("click", () => {
  if (!mediaStream || methodSelect.value !== "classic") return;
  isAutoScanning = true;
  autoScanStartedAt = Date.now();
  lastFaceDetectionAt = 0;
  roiButton.textContent = "Memindai…";
  trackingQuality.textContent = "Mencari wajah…";
  setMessage("Arahkan wajah ke kamera. ROI bahu akan diperkirakan otomatis.");
});

manualRoiButton.addEventListener("click", () => {
  if (!mediaStream || methodSelect.value !== "classic") return;
  isAutoScanning = false;
  isSelecting = true;
  roiHint.hidden = false;
  setMessage("Seret kotak di atas area kedua bahu, lalu lepaskan.");
  overlay.style.cursor = "crosshair";
});

overlay.addEventListener("pointerdown", (event) => {
  if (!isSelecting) return;
  overlay.setPointerCapture(event.pointerId);
  const point = getVideoPointFromEvent(event);
  selectionStart = { ...point, event, latest: point };
  drawOverlay();
});

overlay.addEventListener("pointermove", (event) => {
  if (!isSelecting || !selectionStart) return;
  selectionStart.latest = getVideoPointFromEvent(event);
  drawOverlay();
});

overlay.addEventListener("pointerup", (event) => {
  if (!isSelecting || !selectionStart) return;
  const end = getVideoPointFromEvent(event);
  const left = Math.min(selectionStart.x, end.x);
  const top = Math.min(selectionStart.y, end.y);
  const width = Math.abs(selectionStart.x - end.x);
  const height = Math.abs(selectionStart.y - end.y);
  isSelecting = false;
  selectionStart = null;
  roiHint.hidden = true;
  overlay.style.cursor = "";
  if (width < 24 || height < 24) {
    setMessage("ROI terlalu kecil. Seret kotak yang mencakup area bahu.");
    drawOverlay();
    return;
  }
  roi = { x: left, y: top, width, height };
  anchors = [];
  previousFrame = null;
  roiButton.textContent = "Scan ulang bahu";
  manualRoiButton.textContent = "Sesuaikan ROI";
  setMessage("ROI tersimpan. Tracking klasik sedang berjalan.");
  resetMeasurement();
  drawOverlay();
});

methodSelect.addEventListener("change", updateMethodDescription);
preprocessSelect.addEventListener("change", () => {
  resetMeasurement();
  if (mediaStream) setMessage("Pra-pemrosesan berubah. Data sinyal dikumpulkan kembali.");
});
window.addEventListener("resize", resizeCanvases);
video.addEventListener("loadedmetadata", resizeCanvases);

resizeCanvases();

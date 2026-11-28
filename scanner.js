// Scan continu avec le lecteur de codes-barres intégré à Chrome.
const REARM_MS = 2000; // un code doit disparaître 2 s avant d'être relu
let session = null;

export function stopScanner() {
  if (!session) return;
  clearTimeout(session.timer);
  session.stream?.getTracks().forEach((t) => t.stop());
  session.video.srcObject = null;
  session = null;
}

export async function startScanner(video, onCode, onError) {
  stopScanner();
  if (!('BarcodeDetector' in window)) throw new Error('Scanner non disponible sur ce navigateur');
  const current = session = { video, stream: null, timer: 0 };
  const seen = new Map(); // code -> dernier instant où il a été vu
  let detector;
  try {
    detector = new BarcodeDetector({ formats: ['ean_13'] });
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }
    });
    if (session !== current) { stream.getTracks().forEach((t) => t.stop()); return; }
    current.stream = stream;
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    if (session === current) stopScanner();
    throw e;
  }

  const loop = async () => {
    if (session !== current) return;
    try {
      const codes = await detector.detect(video);
      for (const { rawValue } of codes) {
        if (session !== current) return;
        const isNew = Date.now() - (seen.get(rawValue) ?? 0) > REARM_MS;
        seen.set(rawValue, Date.now());
        if (isNew) {
          await onCode(rawValue);
          seen.set(rawValue, Date.now());
        }
      }
    } catch (e) {
      if (session === current) { stopScanner(); onError(e); }
      return;
    }
    current.timer = setTimeout(loop, 200);
  };
  loop();
}

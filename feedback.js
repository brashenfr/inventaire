// Bip et vibration. Les deux réglages sont mémorisés sur le téléphone.
let audio;

export const settings = { sound: true, vibration: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem('feedback'))); } catch {}

export function setSetting(name, value) {
  settings[name] = value;
  try { localStorage.setItem('feedback', JSON.stringify(settings)); } catch {}
}

// À appeler lors d'un appui sur un bouton : Chrome autorise alors le son.
export function unlockAudio() {
  try { audio ??= new AudioContext(); audio.resume(); } catch {}
}

function tone(freq, start, duration) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  gain.gain.value = 0.2;
  osc.frequency.value = freq;
  osc.connect(gain).connect(audio.destination);
  osc.start(audio.currentTime + start);
  osc.stop(audio.currentTime + start + duration);
}

const SIGNALS = {
  success: { tones: [[880, 0, 0.12]], vibration: [100] },
  duplicate: { tones: [[660, 0, 0.1], [660, 0.18, 0.1]], vibration: [80, 80, 80] },
  error: { tones: [[220, 0, 0.35]], vibration: [350] }
};

export function signal(kind) {
  const { tones, vibration } = SIGNALS[kind];
  if (settings.sound && audio) tones.forEach((t) => tone(...t));
  if (settings.vibration) navigator.vibrate?.(vibration);
}

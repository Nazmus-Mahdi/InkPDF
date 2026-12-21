// Sound for notes: recording from the microphone, and playing recordings back.
// Two features use it:
//   - Audio notes linked to ink: record a lecture while you write; every stroke made during the
//     recording remembers the moment (`audio: { clip, t }` on the object). Tap a stroke later to
//     hear what was said as you wrote it.
//   - Voice notes: a short spoken comment pinned to a spot on the page.
// Recordings are Opus in WebM (about 15 MB per hour) and are saved inside the PDF.

export type ClipKind = 'lecture' | 'voice';

export interface AudioClip {
  id: string;
  kind: ClipKind;
  mime: string;
  bytes: Uint8Array;
  /** Length in ms. */
  dur: number;
  /** When it was recorded (ms since 1970). */
  at: number;
}

/** Start playing this long before the moment a stroke was made, so the sentence isn't cut. */
export const LEAD_IN_MS = 2000;

const MIME = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];

export function fmtTime(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? h + ':' : ''}${mm}:${String(r).padStart(2, '0')}`;
}

export function micError(err: unknown): string {
  const name = (err as any)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Ink PDF isn’t allowed to use the microphone. In Windows Settings → Privacy & security → Microphone, turn on “Let desktop apps access your microphone”.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found. Plug one in, or check that it is turned on.';
  if (name === 'NotReadableError') return 'The microphone is busy in another app, or Windows couldn’t start it.';
  return 'The microphone couldn’t be started.';
}

/** One recording from the microphone. Time spent paused doesn't count. */
export class Recorder {
  private chunks: Blob[] = [];
  private t0 = performance.now();
  private pausedAt: number | null = null;
  private pausedTotal = 0;
  private analyser: AnalyserNode | null = null;
  private ctx: AudioContext | null = null;
  readonly at = Date.now();

  private constructor(private stream: MediaStream, private rec: MediaRecorder) {
    rec.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    try {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.ctx.createMediaStreamSource(stream).connect(this.analyser);
    } catch {
      this.analyser = null;
    }
  }

  static async start(): Promise<Recorder> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const mimeType = MIME.find(m => MediaRecorder.isTypeSupported(m)) ?? '';
    const rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
    const r = new Recorder(stream, rec);
    // A chunk every second, so a long recording isn't held in one piece.
    rec.start(1000);
    return r;
  }

  get paused() {
    return this.pausedAt !== null;
  }

  /** Recorded time so far in ms. */
  elapsed() {
    const now = this.pausedAt ?? performance.now();
    return now - this.t0 - this.pausedTotal;
  }

  pause() {
    if (this.pausedAt !== null || this.rec.state !== 'recording') return;
    this.rec.pause();
    this.pausedAt = performance.now();
  }

  resume() {
    if (this.pausedAt === null) return;
    this.rec.resume();
    this.pausedTotal += performance.now() - this.pausedAt;
    this.pausedAt = null;
  }

  /** Loudness 0..1 right now, for the level meter. */
  level(): number {
    const a = this.analyser;
    if (!a || this.paused) return 0;
    const buf = new Uint8Array(a.fftSize);
    a.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += ((v - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / buf.length) * 4);
  }

  private release() {
    this.stream.getTracks().forEach(t => t.stop());
    void this.ctx?.close().catch(() => {});
  }

  async stop(): Promise<{ bytes: Uint8Array; mime: string; dur: number }> {
    const dur = this.elapsed();
    const done = new Promise<void>(res => { this.rec.onstop = () => res(); });
    if (this.rec.state !== 'inactive') this.rec.stop();
    await done;
    this.release();
    const blob = new Blob(this.chunks, { type: this.rec.mimeType || 'audio/webm' });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: (this.rec.mimeType || 'audio/webm').split(';')[0], dur: Math.round(dur) };
  }

  cancel() {
    this.rec.onstop = null;
    if (this.rec.state !== 'inactive') this.rec.stop();
    this.release();
    this.chunks = [];
  }
}

/** Plays one recording at a time. */
export class Player {
  readonly audio = new Audio();
  clip: AudioClip | null = null;
  private url = '';

  load(clip: AudioClip) {
    if (this.clip === clip) return;
    if (this.url) URL.revokeObjectURL(this.url);
    this.clip = clip;
    this.url = URL.createObjectURL(new Blob([clip.bytes as BlobPart], { type: clip.mime }));
    this.audio.src = this.url;
  }

  async play(clip: AudioClip, fromMs = 0) {
    this.load(clip);
    this.seek(fromMs);
    await this.audio.play();
  }

  seek(ms: number) {
    this.audio.currentTime = Math.max(0, ms) / 1000;
  }

  /** Current position in ms. */
  get time() {
    return this.audio.currentTime * 1000;
  }

  /** Length in ms (recordings from the microphone don't say their length; the clip does). */
  get duration() {
    const d = this.audio.duration;
    return Number.isFinite(d) && d > 0 ? d * 1000 : this.clip?.dur ?? 0;
  }

  stop() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
    this.clip = null;
  }
}

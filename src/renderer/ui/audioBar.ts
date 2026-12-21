// The small bar at the bottom of the page area for sound: while recording audio notes
// (time, level, pause, stop) and while playing a recording (play/pause, position, close).
import { fmtTime, type AudioClip, type Player, type Recorder } from './audio';
import { clear, h, icon } from './dom';

export class AudioBar {
  readonly el: HTMLDivElement;
  private tick: number | undefined;
  private mode: 'rec' | 'play' | null = null;

  constructor(stage: HTMLElement) {
    this.el = h('div', { class: 'audiobar', role: 'toolbar', 'aria-label': 'Recording' });
    this.el.hidden = true;
    stage.append(this.el);
  }

  get showing() {
    return this.mode;
  }

  hide() {
    clearInterval(this.tick);
    this.mode = null;
    this.el.hidden = true;
    clear(this.el);
  }

  private btn(name: string, title: string, run: () => void, cls = '') {
    return h('button', { type: 'button', class: 'ab-btn ' + cls, title, 'aria-label': title, onclick: run }, icon(name, 16));
  }

  /** Recording audio notes: what you write now is linked to this moment of the recording. */
  recording(rec: Recorder, onStop: () => void) {
    this.hide();
    this.mode = 'rec';
    this.el.classList.remove('playing');
    this.el.classList.add('recording');
    const time = h('span', { class: 'ab-time' });
    const bar = h('i', {});
    const meter = h('span', { class: 'ab-meter', 'aria-hidden': 'true' }, bar);
    const pause = this.btn('pause', 'Pause recording', () => {
      if (rec.paused) rec.resume();
      else rec.pause();
      update();
    });
    const update = () => {
      time.textContent = `${rec.paused ? 'Paused' : 'Recording'} ${fmtTime(rec.elapsed())}`;
      bar.style.transform = `scaleX(${rec.level().toFixed(2)})`;
      clear(pause);
      pause.append(icon(rec.paused ? 'mic' : 'pause', 16));
      pause.title = rec.paused ? 'Resume recording' : 'Pause recording';
      this.el.classList.toggle('paused', rec.paused);
    };
    this.el.append(
      h('span', { class: 'rec-dot', 'aria-hidden': 'true' }),
      time,
      meter,
      pause,
      h('button', { type: 'button', class: 'ab-btn ab-stop', title: 'Stop recording', onclick: onStop }, icon('stop', 16), h('span', {}, 'Stop')),
    );
    update();
    this.tick = setInterval(update, 100) as unknown as number;
    this.el.hidden = false;
  }

  /** Playing a recording: play/pause, where it is, and a slider to move through it. */
  player(player: Player, clips: AudioClip[], onPick: (c: AudioClip) => void, onClose: () => void) {
    this.hide();
    this.mode = 'play';
    this.el.classList.remove('recording', 'paused');
    this.el.classList.add('playing');
    const a = player.audio;
    const toggle = this.btn('play', 'Play', () => {
      if (a.paused) void a.play();
      else a.pause();
    }, 'ab-play');
    const time = h('span', { class: 'ab-time' });
    const range = h('input', { type: 'range', class: 'ab-range', min: '0', max: '1000', value: '0', 'aria-label': 'Position' }) as HTMLInputElement;
    let dragging = false;
    range.addEventListener('input', () => {
      dragging = true;
      player.seek((Number(range.value) / 1000) * player.duration);
      update();
    });
    range.addEventListener('change', () => { dragging = false; });
    const update = () => {
      const d = player.duration;
      time.textContent = `${fmtTime(player.time)} / ${fmtTime(d)}`;
      if (!dragging && d) range.value = String(Math.round((player.time / d) * 1000));
      clear(toggle);
      toggle.append(icon(a.paused ? 'play' : 'pause', 16));
      toggle.title = a.paused ? 'Play' : 'Pause';
    };
    const parts: Node[] = [toggle, time, range];
    // Several recordings in this PDF: pick which one.
    const lectures = clips.filter(c => c.kind === 'lecture');
    if (lectures.length > 1 && player.clip?.kind === 'lecture') {
      const sel = h('select', { class: 'ab-pick', 'aria-label': 'Recording' }, ...lectures.map((c, i) => h('option', { value: c.id, selected: c === player.clip }, `${i + 1}. ${new Date(c.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`))) as HTMLSelectElement;
      sel.addEventListener('change', () => {
        const c = lectures.find(x => x.id === sel.value);
        if (c) onPick(c);
      });
      parts.push(sel);
    }
    parts.push(this.btn('close', 'Close', onClose));
    this.el.append(...parts);
    update();
    this.tick = setInterval(update, 200) as unknown as number;
    this.el.hidden = false;
  }
}

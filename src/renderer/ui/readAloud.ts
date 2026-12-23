// Reads a PDF aloud with the voices Windows has, offline. The sentence being read is marked and kept in view.
// It starts at the selected words, or at the first sentence in the window, and goes on to the next pages.
import { boxesAt, pageLines, showBoxes, textReady } from '../pdf/places';
import { LINE } from '../pdf/textFit';
import type { DocViewer } from '../pdf/viewer';
import { sentencesOf, type Sentence } from '../sentences';
import { h, icon, clear } from './dom';
import type { MiniBar } from './miniBar';
import { toast } from './overlay';

const KEY = 'ink.voice';
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

export class ReadAloud {
  private view: DocViewer | null = null;
  private page = 0;
  private list: Sentence[] = [];
  private i = 0;
  private paused = false;
  /** Grows with every start and stop, so what an older sentence reports is ignored. */
  private run = 0;
  private playBtn: HTMLButtonElement | null = null;
  private set = { voice: '', rate: 1, ...(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })() } as { voice: string; rate: number };

  constructor(private bar: MiniBar, private noText: () => void) {}

  get on() { return !!this.view; }

  async start(view: DocViewer) {
    if (this.on) return this.bar.close();
    const from = view.selectedPlace();
    const run = ++this.run;
    this.view = view;
    this.page = from?.page ?? view.page;
    this.paused = false;
    await this.voices();
    if (run !== this.run) return;
    this.open();
    await this.load(from?.spot);
  }

  private stop() {
    this.run++;
    speechSynthesis.cancel();
    this.view?.container.querySelectorAll('.say-now').forEach(e => e.remove());
    this.view = null;
  }

  /** The voices arrive a moment after the first time they are asked for. */
  private voices(): Promise<SpeechSynthesisVoice[]> {
    const now = speechSynthesis.getVoices();
    if (now.length) return Promise.resolve(now);
    return new Promise(res => {
      const end = () => { clearTimeout(t); speechSynthesis.removeEventListener('voiceschanged', end); res(speechSynthesis.getVoices()); };
      const t = setTimeout(end, 1500);
      speechSynthesis.addEventListener('voiceschanged', end);
    });
  }

  private voice(): SpeechSynthesisVoice | undefined {
    const all = speechSynthesis.getVoices();
    return all.find(v => v.voiceURI === this.set.voice) ?? all.find(v => v.default && v.lang.startsWith('en')) ?? all.find(v => v.lang.startsWith('en')) ?? all[0];
  }

  private save() { localStorage.setItem(KEY, JSON.stringify(this.set)); }

  private open() {
    const speed = h('select', { class: 'field small', 'aria-label': 'Speed', title: 'Speed' }, ...SPEEDS.map(s => h('option', { value: String(s), selected: s === this.set.rate }, `${s}×`)));
    speed.addEventListener('change', () => { this.set.rate = Number(speed.value); this.save(); this.say(); });
    const cur = this.voice(), voices = h('select', { class: 'field small mb-voice', 'aria-label': 'Voice', title: 'Voice' },
      ...speechSynthesis.getVoices().map(v => h('option', { value: v.voiceURI, selected: v === cur }, v.name.replace(/^Microsoft | - .*$| Desktop$/g, '') + ` (${v.lang})`)));
    voices.addEventListener('change', () => { this.set.voice = voices.value; this.save(); this.say(); });
    this.playBtn = this.bar.button('pause', 'Pause (Space)', () => this.toggle());
    this.bar.open('Read aloud', [
      this.bar.button('prev', 'Sentence before', () => this.go(-1)), this.playBtn, this.bar.button('next', 'Next sentence', () => this.go(1)),
      h('div', { class: 'vsep' }), speed, voices,
    ], () => this.stop());
  }

  toggle() {
    this.paused = !this.paused;
    if (this.playBtn) {
      clear(this.playBtn);
      this.playBtn.append(icon(this.paused ? 'play' : 'pause', 16));
      this.playBtn.title = this.paused ? 'Go on (Space)' : 'Pause (Space)';
      this.playBtn.setAttribute('aria-label', this.playBtn.title);
    }
    // Windows' own pause can't be trusted to go on: the sentence starts again.
    if (this.paused) { this.run++; speechSynthesis.cancel(); }
    else this.say();
  }

  private go(d: 1 | -1) {
    if (this.i + d < 0) return this.say();
    this.i += d;
    this.say();
  }

  /** The sentences of the page, from a place on it or from the first one in the window. */
  private async load(spot?: string) {
    const v = this.view!, run = this.run;
    await textReady(v, this.page);
    if (run !== this.run || this.view !== v) return;
    const lines = pageLines(v, this.page);
    // In a tagged PDF (Word, browsers) the line break can stand outside the element its line is in.
    const order = [...(lines[0]?.closest('.textLayer')?.querySelectorAll(`br, ${LINE}`) ?? [])], ends = new Set(order.filter((_, i) => order[i + 1]?.localName === 'br'));
    this.list = sentencesOf(lines.map(l => ({ text: l.textContent ?? '', eol: ends.has(l), size: parseFloat(l.style.getPropertyValue('--font-height')) || undefined })));
    this.i = 0;
    if (spot) {
      const [a, b] = spot.split(',').map(Number);
      this.i = Math.max(0, this.list.findIndex(s => { const [, , c, d] = s.spot.split(',').map(Number); return c > a || (c === a && d > b); }));
    } else if (this.page === v.page) {
      const top = v.container.getBoundingClientRect().top;
      this.i = Math.max(0, this.list.findIndex(s => { const [a] = s.spot.split(',').map(Number); return (lines[a]?.getBoundingClientRect().bottom ?? 0) > top + 4; }));
    }
    if (!this.list.length && !spot && this.page === v.page && !this.said) {
      this.bar.close();
      return this.noText();
    }
    this.say();
  }

  private said = false;

  private say() {
    const v = this.view;
    if (!v || this.paused) return;
    const run = ++this.run, s = this.list[this.i];
    speechSynthesis.cancel();
    if (!s) return void this.nextPage();
    showBoxes(v, this.page, boxesAt(v, this.page, s.spot), 'say-now', true);
    const u = new SpeechSynthesisUtterance(s.text), voice = this.voice();
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.rate = this.set.rate;
    u.onend = () => { if (run === this.run) { this.said = true; this.i++; this.say(); } };
    u.onerror = e => {
      if (run !== this.run || e.error === 'canceled' || e.error === 'interrupted') return;
      this.bar.close();
      toast('Windows couldn’t read this aloud. Check that a voice is installed: Settings → Time & language → Speech.', 7000);
    };
    speechSynthesis.speak(u);
  }

  /** The page changed its size: the mark goes where the words are now. */
  remark() {
    const v = this.view, s = this.list[this.i];
    if (v && s) requestAnimationFrame(() => { if (v === this.view) showBoxes(v, this.page, boxesAt(v, this.page, s.spot), 'say-now', true); });
  }

  private async nextPage() {
    const v = this.view!;
    if (this.page >= v.pageCount) { this.bar.close(); return void toast('That was the last page.'); }
    v.container.querySelectorAll('.say-now').forEach(e => e.remove());
    this.page++;
    v.page = this.page;
    await this.load('0,0,0,0');
  }
}

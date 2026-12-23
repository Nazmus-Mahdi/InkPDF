// Equations in notes, drawn by MathJax (the same as Insert equation on a PDF; loaded with the first one).
import { loadMathJax } from '../math/latex';

export interface Drawn { html: string; error: string }

const done = new Map<string, Drawn>();
const waiting = new Map<string, Promise<Drawn>>();
const key = (tex: string, display: boolean) => (display ? 'd' : 'i') + tex;

/** An equation drawn before, at once. */
export const drawnMath = (tex: string, display: boolean) => done.get(key(tex, display));

/** The equation as an <svg> that follows the size and colour of the text around it. */
export function drawMath(tex: string, display: boolean): Promise<Drawn> {
  const k = key(tex, display);
  let p = waiting.get(k);
  if (!p) {
    p = (async () => {
      let r: Drawn;
      try {
        await loadMathJax();
        const node: HTMLElement = await window.MathJax.tex2svgPromise(tex, { display });
        const svg = node.querySelector('svg') as SVGSVGElement, vb = svg.viewBox.baseVal, em = (v: number) => (v / 1000).toFixed(4) + 'em';
        svg.setAttribute('width', em(vb.width));
        svg.setAttribute('height', em(vb.height));
        svg.setAttribute('style', `vertical-align:${em(-(vb.height + vb.y))}`);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', tex);
        r = { html: svg.outerHTML, error: svg.querySelector('[data-mjx-error]')?.getAttribute('data-mjx-error') ?? '' };
      } catch (err: any) {
        r = { html: '', error: String(err?.message ?? err) };
      }
      if (done.size > 2000) done.clear(), waiting.clear();
      done.set(k, r);
      return r;
    })();
    waiting.set(k, p);
  }
  return p;
}

/** Puts a drawn equation into an element; one that can't be read keeps its text, with the reason as tooltip. */
export function showMath(el: HTMLElement, tex: string, d: Drawn) {
  el.classList.toggle('failed', !!d.error);
  el.title = d.error ? `This equation can’t be read: ${d.error}` : '';
  if (d.error) el.textContent = tex;
  else el.innerHTML = d.html;
}

/** Draws the equations of the reading view (or an exported page). */
export async function fillMath(root: ParentNode) {
  await Promise.all([...root.querySelectorAll<HTMLElement>('.md-math[data-tex]')].map(async el => showMath(el, el.dataset.tex!, await drawMath(el.dataset.tex!, el.classList.contains('display')))));
}

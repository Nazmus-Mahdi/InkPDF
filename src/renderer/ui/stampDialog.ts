// "Make a stamp…": your own word or short phrase, a colour, and today's date if you want it.
import { STAMP_COLORS, stampSvg, type StampSpec } from '../canvas/stamps';
import { h } from './dom';
import { showDialog } from './overlay';

const NAMES: Record<string, string> = { green: 'Green', red: 'Red', blue: 'Blue', black: 'Black', purple: 'Purple' };

export async function stampDialog(): Promise<StampSpec | null> {
  const spec: StampSpec = { text: '', color: STAMP_COLORS.blue, date: true };
  const input = h('input', { class: 'field', maxlength: 40, placeholder: 'For example: Paid, Checked, Sent to client', 'aria-label': 'Stamp text', autofocus: true });
  const preview = h('img', { class: 'stamp-preview', alt: '' });
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Colour' });
  const date = h('input', { type: 'checkbox', checked: true });
  const redraw = () => {
    spec.text = input.value;
    spec.date = date.checked;
    const { svg, height } = stampSvg({ ...spec, text: spec.text.trim() || 'Your text' });
    preview.style.height = height * 1.4 + 'px';
    preview.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    for (const b of swatches.children) b.classList.toggle('on', (b as HTMLElement).dataset.color === spec.color);
  };
  for (const [key, c] of Object.entries(STAMP_COLORS)) {
    swatches.append(h('button', {
      type: 'button', class: 'swatch', role: 'radio', title: NAMES[key], 'aria-label': NAMES[key], 'data-color': c, style: { '--c': c },
      onclick: () => { spec.color = c; redraw(); },
    }));
  }
  input.addEventListener('input', redraw);
  date.addEventListener('change', redraw);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') (input.closest('dialog')!.querySelector('.primary') as HTMLButtonElement).click();
  });
  redraw();
  const r = await showDialog({
    title: 'Make a stamp',
    body: h('div', { class: 'stack' },
      input,
      swatches,
      h('label', { class: 'check' }, date, "Add today's date"),
      h('div', { class: 'stamp-preview-wrap' }, preview),
    ),
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Place stamp', primary: true }],
    onAction: id => id !== 'ok' || !!input.value.trim(),
  });
  if (r !== 'ok' || !input.value.trim()) return null;
  return { text: input.value.trim().slice(0, 40), color: spec.color, date: date.checked };
}

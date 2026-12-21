// Voice notes: click the page to record a short spoken comment, pinned there as a small icon.
// Click the icon while reading (or double-click it with the select tool) to hear it. Saved as a
// standard PDF file-attachment annotation holding the recording, so other readers show the
// icon and can play the file too.
import { Path } from 'fabric';
import type { Surface as Board } from '../surface';
import type { Tool } from '../tool';

/** A round-cornered speech bubble (22 × 23) with a microphone inside. */
const ICON = 'M3 0 H19 Q22 0 22 3 V15 Q22 18 19 18 H10 L5 23 V18 H3 Q0 18 0 15 V3 Q0 0 3 0 Z '
  + 'M11 3.2 Q13 3.2 13 5.2 V8.8 Q13 10.8 11 10.8 Q9 10.8 9 8.8 V5.2 Q9 3.2 11 3.2 Z '
  + 'M7 8.4 Q7 12.6 11 12.6 Q15 12.6 15 8.4 M11 12.6 V15';

export const VOICE_COLOR = '#8fd3ff';

/** The icon for a voice note with its tip at (x, y). */
export function makeVoice(x: number, y: number, clip: string, label: string): Path {
  const p = new Path(ICON, {
    left: x - 5,
    top: y - 23,
    originX: 'left',
    originY: 'top',
    fill: VOICE_COLOR,
    stroke: '#2b2b2b',
    strokeWidth: 0.9,
    strokeLineJoin: 'round',
    strokeLineCap: 'round',
    kind: 'voice',
    note: label,
    audio: { clip, t: 0 },
  } as any);
  p.set({ hasControls: false, lockScalingX: true, lockScalingY: true, lockRotation: true });
  return p;
}

export class VoiceTool implements Tool {
  readonly name = 'voice' as const;
  fabricInput = false;
  cursor = 'copy';
  private at: { x: number; y: number } | null = null;

  constructor(private board: Board) {}

  activate() {}
  deactivate() {}

  down(_e: PointerEvent, p: { x: number; y: number }) {
    this.at = { x: p.x, y: p.y };
  }

  // Like a comment, the recorder opens after the click has finished.
  up() {
    const p = this.at;
    this.at = null;
    if (p) setTimeout(() => this.board.recordVoice?.(p), 60);
  }
}

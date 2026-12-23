// Custom properties stored on Fabric objects and kept in JSON.
import { FabricObject } from 'fabric';
import type { GraphConfig } from '../math/graph';

/** texthl: a highlight over selected PDF text (saved as a standard Highlight annotation). */
export type ObjKind = 'ink' | 'highlight' | 'texthl' | 'shape' | 'text' | 'equation' | 'graph' | 'image' | 'comment' | 'measure' | 'voice';

export interface InkData {
  /** Flat [x, y, pressure, ...] in the path's original coordinates. */
  pts: number[];
  size: number;
  thinning: number;
  simulate: boolean;
}

export interface EquationData {
  latex: string;
  color: string;
  fontSize: number;
}

declare module 'fabric' {
  interface FabricObject {
    id?: string;
    kind?: ObjKind;
    ink?: InkData;
    eq?: EquationData;
    graph?: GraphConfig;
    locked?: boolean;
    /** The text of a sticky-note comment. */
    note?: string;
    /** Marked words that are underlined or struck through, not highlighted. */
    mark?: 'underline' | 'strike';
    /** The boxes of those words, one a line ([left, top, right, bottom], as in the path): the drawn line is thinner. */
    lines?: number[][];
    /** A measurement: its points (flat x, y), whether it is an area, and the value shown. */
    measure?: { pts: number[]; closed: boolean; label: string };
    /** A recording this object belongs to, and the moment in it (ms): ink written while recording, or a voice note. */
    audio?: { clip: string; t: number };
  }
  interface SerializedObjectProps {
    id?: string;
    kind?: ObjKind;
    ink?: InkData;
    eq?: EquationData;
    graph?: GraphConfig;
    locked?: boolean;
    note?: string;
    mark?: 'underline' | 'strike';
    lines?: number[][];
    measure?: { pts: number[]; closed: boolean; label: string };
    audio?: { clip: string; t: number };
  }
}

FabricObject.customProperties = ['id', 'kind', 'ink', 'eq', 'graph', 'locked', 'note', 'mark', 'lines', 'measure', 'audio'];

/** Applies or clears the lock flags that stop an object from being transformed. */
export function applyLock(o: FabricObject, locked: boolean) {
  // A text highlight stays on its text: it can be recoloured or deleted, but not moved or resized.
  const fixed = locked || o.kind === 'texthl';
  // A sticky note keeps its size but can still be moved.
  if ((o.kind === 'comment' || o.kind === 'measure' || o.kind === 'voice') && !locked) {
    o.set({ locked, lockMovementX: false, lockMovementY: false, lockScalingX: true, lockScalingY: true, lockRotation: true, hasControls: false });
    return;
  }
  o.set({
    locked,
    lockMovementX: fixed,
    lockMovementY: fixed,
    lockScalingX: fixed,
    lockScalingY: fixed,
    lockRotation: fixed,
    hasControls: !fixed,
  });
}

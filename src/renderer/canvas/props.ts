// Custom properties stored on Fabric objects and kept in JSON.
import { FabricObject } from 'fabric';
import type { GraphConfig } from '../math/graph';

/** texthl: a highlight over selected PDF text (saved as a standard Highlight annotation). */
export type ObjKind = 'ink' | 'highlight' | 'texthl' | 'shape' | 'text' | 'equation' | 'graph' | 'image' | 'comment';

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
  }
  interface SerializedObjectProps {
    id?: string;
    kind?: ObjKind;
    ink?: InkData;
    eq?: EquationData;
    graph?: GraphConfig;
    locked?: boolean;
    note?: string;
  }
}

FabricObject.customProperties = ['id', 'kind', 'ink', 'eq', 'graph', 'locked', 'note'];

/** Applies or clears the lock flags that stop an object from being transformed. */
export function applyLock(o: FabricObject, locked: boolean) {
  // A text highlight stays on its text: it can be recoloured or deleted, but not moved or resized.
  const fixed = locked || o.kind === 'texthl';
  // A sticky note keeps its size but can still be moved.
  if (o.kind === 'comment' && !locked) {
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

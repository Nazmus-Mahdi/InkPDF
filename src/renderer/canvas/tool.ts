import type { Surface as Board } from './surface';

export type ToolName = 'select' | 'pen' | 'highlighter' | 'eraser' | 'shape' | 'text' | 'hand' | 'laser' | 'snip' | 'comment' | 'measure' | 'voice';

/** A tool receives raw pointer events in scene coordinates when it owns input. */
export interface Tool {
  name: ToolName;
  /** true: Fabric handles selection and transforms (select, text). */
  fabricInput: boolean;
  cursor: string;
  activate(board: Board): void;
  deactivate(board: Board): void;
  down?(e: PointerEvent, p: { x: number; y: number; pressure: number }): void;
  move?(e: PointerEvent, pts: { x: number; y: number; pressure: number }[]): void;
  up?(e: PointerEvent): void;
  hover?(p: { x: number; y: number }): void;
  leave?(): void;
}

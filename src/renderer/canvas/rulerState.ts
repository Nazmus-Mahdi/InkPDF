// The ruler's drawing edge, shared with the pen and highlighter (set by ui/ruler.ts while it shows).
export type ClientLine = { a: { x: number; y: number }; b: { x: number; y: number } };

/** Returns the ruler edge (in client px) if the point is close enough to draw along it. */
export const rulerHook: { near: ((x: number, y: number) => ClientLine | null) | null } = { near: null };

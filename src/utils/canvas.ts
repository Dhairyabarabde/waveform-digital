/**
 * The app is rendered inside a CSS-scaled stage, so a canvas' device pixel size depends on both
 * the stage scale and the devicePixelRatio. Returns the pixel size and `u`, device pixels per CSS px.
 */
export function fitCanvas(c: HTMLCanvasElement): { w: number; h: number; u: number } | null {
  const cw = c.clientWidth;
  const ch = c.clientHeight;
  if (!cw || !ch) return null;
  const r = c.getBoundingClientRect();
  const s = r.width / cw || 1;
  const u = s * (window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(cw * u));
  const h = Math.max(1, Math.round(ch * u));
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return { w, h, u };
}

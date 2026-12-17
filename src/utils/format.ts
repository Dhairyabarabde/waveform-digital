export function fmtTime(sec: number, tenths = true): string {
  if (!isFinite(sec)) return "--:--";
  const neg = sec < 0;
  const s = Math.abs(sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  const whole = Math.floor(r);
  const t = Math.floor((r - whole) * 10);
  const base = `${m.toString().padStart(2, "0")}:${whole.toString().padStart(2, "0")}`;
  return (neg ? "-" : "") + base + (tenths ? `.${t}` : "");
}

export function fmtDuration(sec: number | null | undefined): string {
  if (sec == null || !isFinite(sec)) return "--:--";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function fmtBytes(n: number): string {
  if (n > 1e9) return (n / 1e9).toFixed(2) + " GB";
  if (n > 1e6) return (n / 1e6).toFixed(1) + " MB";
  return Math.round(n / 1e3) + " KB";
}

export function fmtSigned(v: number, digits = 1): string {
  const s = v.toFixed(digits);
  return v > 0 ? "+" + s : s;
}

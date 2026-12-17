import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { fitCanvas } from "../utils/canvas";
import { cn } from "../utils/cn";
import { AMBER } from "./ui";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// ------------------------------------------------------------------------------------------ Knob

interface KnobProps {
  value: number;
  onChange: (v: number) => void;
  label: string;
  size?: number;
  color?: string;
  bipolar?: boolean;
  def?: number;
  format?: (v: number) => string;
  onGrab?: () => void;
  disabled?: boolean;
}

export function Knob({ value, onChange, label, size = 38, color = AMBER, bipolar = false, def, format, onGrab, disabled }: KnobProps) {
  const [drag, setDrag] = useState(false);
  const [hover, setHover] = useState(false);
  const start = useRef({ y: 0, v: 0 });
  const c = size / 2;
  const r = c - 2.5;
  const angle = -135 + value * 270;
  const polar = (deg: number, rad: number): [number, number] => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [c + rad * Math.cos(a), c + rad * Math.sin(a)];
  };
  const arc = (d0: number, d1: number, rad: number) => {
    const [x0, y0] = polar(d0, rad);
    const [x1, y1] = polar(d1, rad);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${rad} ${rad} 0 ${Math.abs(d1 - d0) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  const a0 = bipolar ? 0 : -135;
  const [lo, hi] = angle >= a0 ? [a0, angle] : [angle, a0];
  const showValue = (drag || hover) && format;

  const down = (e: RPointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, v: value };
    setDrag(true);
    onGrab?.();
  };
  const move = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    const sens = e.shiftKey ? 800 : 190;
    let v = clamp01(start.current.v + (start.current.y - e.clientY) / sens);
    if (bipolar && Math.abs(v - 0.5) < 0.018) v = 0.5;
    onChange(v);
  };
  return (
    <div className="flex flex-col items-center gap-[3px]" style={{ width: size + 10 }} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      <svg
        width={size}
        height={size}
        className={cn("touch-none", disabled ? "opacity-40" : "cursor-ns-resize")}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => setDrag(false)}
        onPointerCancel={() => setDrag(false)}
        onDoubleClick={() => def !== undefined && onChange(def)}
        onWheel={(e) => !disabled && onChange(clamp01(value - e.deltaY * 0.0009))}
      >
        <path d={arc(-135, 135, r)} stroke="#25252a" strokeWidth={2.4} fill="none" strokeLinecap="round" />
        {hi - lo > 0.5 && <path d={arc(lo, hi, r)} stroke={color} strokeWidth={2.4} fill="none" strokeLinecap="round" style={{ filter: `drop-shadow(0 0 3px ${color}66)` }} />}
        <circle cx={c} cy={c} r={r - 3.5} fill="#19191c" stroke="#08080a" strokeWidth={1.2} />
        <circle cx={c} cy={c} r={r - 4.5} fill="none" stroke="#2c2c32" strokeWidth={2.2} strokeDasharray="1 1.5" />
        <circle cx={c} cy={c} r={r - 8} fill="#222226" stroke="#34343a" strokeWidth={0.8} />
        <line
          x1={polar(angle, r - 15)[0]}
          y1={polar(angle, r - 15)[1]}
          x2={polar(angle, r - 4.5)[0]}
          y2={polar(angle, r - 4.5)[1]}
          stroke={drag ? color : "#f2f2f4"}
          strokeWidth={2}
          strokeLinecap="round"
        />
      </svg>
      <span className={cn("cap whitespace-nowrap leading-none", showValue && "mono !text-white")} style={showValue ? { color } : undefined}>
        {showValue ? format!(value) : label}
      </span>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ Fader

interface FaderProps {
  value: number;
  onChange: (v: number) => void;
  orientation?: "v" | "h";
  length?: number;
  color?: string;
  def?: number;
  onGrab?: () => void;
  ticks?: boolean;
  cap?: number;
}

export function Fader({ value, onChange, orientation = "v", length = 110, color = AMBER, def, onGrab, ticks = true, cap = 30 }: FaderProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const vertical = orientation === "v";
  const calc = (e: RPointerEvent<HTMLDivElement>) => {
    const rect = ref.current!.getBoundingClientRect();
    const frac = vertical ? (rect.bottom - e.clientY) / rect.height : (e.clientX - rect.left) / rect.width;
    return clamp01((frac * length - cap / 2) / (length - cap));
  };
  const pos = value * (length - cap);
  const tickMarks = Array.from({ length: 11 }, (_, i) => i);
  return (
    <div
      ref={ref}
      className="relative touch-none"
      style={vertical ? { width: 30, height: length } : { width: length, height: 30 }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        onGrab?.();
        onChange(calc(e));
      }}
      onPointerMove={(e) => dragging.current && onChange(calc(e))}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      onDoubleClick={() => def !== undefined && onChange(def)}
    >
      {/* groove */}
      <div
        className="absolute rounded-full bg-black"
        style={
          vertical
            ? { left: 13, top: 4, bottom: 4, width: 4, boxShadow: "0 0 0 1px #2c2c32" }
            : { top: 13, left: 4, right: 4, height: 4, boxShadow: "0 0 0 1px #2c2c32" }
        }
      />
      {ticks &&
        tickMarks.map((i) => {
          const f = i / 10;
          const p = cap / 2 + f * (length - cap);
          return vertical ? (
            <div key={i} className="absolute bg-[#3a3a42]" style={{ bottom: p - 0.5, left: i % 5 === 0 ? 2 : 5, width: i % 5 === 0 ? 7 : 4, height: 1 }} />
          ) : (
            <div key={i} className="absolute bg-[#3a3a42]" style={{ left: p - 0.5, top: i % 5 === 0 ? 2 : 5, height: i % 5 === 0 ? 7 : 4, width: 1 }} />
          );
        })}
      {/* cap */}
      <div
        className="absolute rounded-[3px] border border-black"
        style={{
          ...(vertical ? { left: 3, width: 24, height: cap, bottom: pos } : { top: 3, height: 24, width: cap, left: pos }),
          background: vertical
            ? "linear-gradient(180deg,#58585f 0%,#3a3a40 45%,#2a2a2f 55%,#3b3b41 100%)"
            : "linear-gradient(90deg,#58585f 0%,#3a3a40 45%,#2a2a2f 55%,#3b3b41 100%)",
          boxShadow: "0 2px 5px rgba(0,0,0,.7), inset 0 1px 0 rgba(255,255,255,.12)",
        }}
      >
        <div
          className="absolute"
          style={
            vertical
              ? { left: 3, right: 3, top: "50%", height: 2, marginTop: -1, background: color, boxShadow: `0 0 6px ${color}` }
              : { top: 3, bottom: 3, left: "50%", width: 2, marginLeft: -1, background: color, boxShadow: `0 0 6px ${color}` }
          }
        />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ Meter

interface MeterProps {
  read: () => number;
  width?: number;
  height?: number;
  segments?: number;
}

export function Meter({ read, width = 8, height = 110, segments = 26 }: MeterProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    const cv = ref.current!;
    const g = cv.getContext("2d")!;
    let raf = 0;
    let level = 0;
    let peak = 0;
    let peakAt = 0;
    const loop = (t: number) => {
      const fit = fitCanvas(cv);
      if (fit) {
        const { w, h, u } = fit;
        const lin = readRef.current();
        const db = 20 * Math.log10(Math.max(lin, 1e-5));
        const f = Math.min(1, Math.max(0, (db + 54) / 57));
        level = f > level ? f : level * 0.86 + f * 0.14;
        if (f >= peak) {
          peak = f;
          peakAt = t;
        } else if (t - peakAt > 900) peak = Math.max(level, peak - 0.012);
        g.clearRect(0, 0, w, h);
        const gap = 1.5 * u;
        const segH = (h - gap * (segments - 1)) / segments;
        for (let i = 0; i < segments; i++) {
          const segTop = (i + 1) / segments;
          const segDb = segTop * 57 - 54;
          const lit = segTop <= level + 0.5 / segments;
          const y = h - (i + 1) * segH - i * gap;
          let col = "#26262b";
          if (lit) col = segDb > -1.5 ? "#ff4a38" : segDb > -12 ? "#ffa52e" : "#dcdce0";
          g.fillStyle = col;
          g.globalAlpha = lit ? (segDb > -12 ? 1 : 0.8) : 1;
          g.fillRect(0, y, w, segH);
        }
        g.globalAlpha = 1;
        if (peak > 0.02) {
          const i = Math.min(segments - 1, Math.floor(peak * segments));
          const y = h - (i + 1) * segH - i * gap;
          g.fillStyle = peak > 0.97 ? "#ff4a38" : "#ffffff";
          g.fillRect(0, y, w, segH);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [segments]);
  return <canvas ref={ref} style={{ width, height }} className="block rounded-[1px]" />;
}

import { useEffect, useRef, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { cn } from "../utils/cn";

export const DECK_COLORS = ["#ff9a2e", "#5ccbe6"] as const;
export const AMBER = "#ff9d2e";

interface BtnProps {
  children?: ReactNode;
  active?: boolean;
  color?: string;
  onClick?: () => void;
  onDown?: () => void;
  onUp?: () => void;
  disabled?: boolean;
  className?: string;
  title?: string;
  style?: CSSProperties;
}

/** momentary / latching hardware style button */
export function Btn({ children, active, color = AMBER, onClick, onDown, onUp, disabled, className, title, style }: BtnProps) {
  const st: CSSProperties = active
    ? { color, borderColor: color, background: `${color}1f`, boxShadow: `inset 0 0 0 1px ${color}33, 0 0 12px ${color}22`, ...style }
    : { ...style };
  const handlers: Record<string, unknown> = {};
  if (onDown || onUp) {
    handlers.onPointerDown = (e: RPointerEvent<HTMLButtonElement>) => {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      onDown?.();
    };
    handlers.onPointerUp = () => onUp?.();
    handlers.onPointerCancel = () => onUp?.();
  }
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      style={st}
      {...handlers}
      className={cn(
        "btn-press inline-flex items-center justify-center rounded-[3px] border border-line bg-[#1a1a1e] px-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#c9c9cf] transition-colors",
        "hover:border-[#44444c] hover:bg-[#202025] hover:text-white disabled:opacity-35 disabled:hover:border-line disabled:hover:bg-[#1a1a1e]",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Led({ on, color = AMBER, size = 6, pulse }: { on: boolean; color?: string; size?: number; pulse?: boolean }) {
  return (
    <span
      className={cn("inline-block rounded-full", pulse && on && "wf-pulse")}
      style={{
        width: size,
        height: size,
        background: on ? color : "#2a2a2f",
        boxShadow: on ? `0 0 8px ${color}` : "none",
      }}
    />
  );
}

export function Cap({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("cap", className)}>{children}</span>;
}

/** Chip used for tiny status labels like EST. */
export function Chip({ children, tone = "mute", title }: { children: ReactNode; tone?: "mute" | "amber" | "warn" | "ok"; title?: string }) {
  const tones = {
    mute: "border-line text-mute",
    amber: "border-amber/50 text-amber",
    warn: "border-[#c9503c]/60 text-[#ff7a64]",
    ok: "border-[#3aa876]/50 text-[#58d69b]",
  };
  return (
    <span title={title} className={cn("rounded-[2px] border px-1 py-px text-[8px] font-bold uppercase leading-none tracking-[0.12em]", tones[tone])}>
      {children}
    </span>
  );
}

/** text node updated from a requestAnimationFrame loop without re-rendering React */
export function RafText({ get, className }: { get: () => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let last = "";
    const loop = () => {
      const t = get();
      if (t !== last && ref.current) {
        ref.current.textContent = t;
        last = t;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [get]);
  return <span ref={ref} className={className} />;
}

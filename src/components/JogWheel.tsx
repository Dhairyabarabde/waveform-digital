import { useEffect, useRef, useState } from "react";
import type { DeckId } from "../types";
import { engine } from "../audio/engine";
import { jogEnd, jogMove } from "../actions";
import { useStore } from "../store";
import { DECK_COLORS } from "./ui";

/** 33 1/3 rpm = 1.8 s per revolution */
const REV_SEC = 1.8;

export function JogWheel({ id, size = 170 }: { id: DeckId; size?: number }) {
  const color = DECK_COLORS[id];
  const art = useStore((s) => s.decks[id].track?.artwork ?? null);
  const status = useStore((s) => s.decks[id].status);
  const platter = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const [held, setHeld] = useState(false);
  const st = useRef({ last: 0, lastT: 0, vel: 0, lastMove: 0, timer: 0 });
  const circ = 2 * Math.PI * (size / 2 - 5);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const dur = engine.duration(id);
      const pos = engine.position(id, true);
      if (platter.current) platter.current.style.transform = `rotate(${((pos / REV_SEC) * 360) % 360}deg)`;
      if (ring.current) ring.current.style.strokeDashoffset = String(circ * (1 - (dur ? pos / dur : 0)));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [id, circ]);

  useEffect(() => () => window.clearInterval(st.current.timer), []);

  const angleOf = (e: React.PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (status !== "ready") return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) > r.width / 2) return;
    el.setPointerCapture(e.pointerId);
    setHeld(true);
    const s = st.current;
    s.last = angleOf(e, el);
    s.lastT = e.timeStamp;
    s.vel = 0;
    s.lastMove = performance.now();
    window.clearInterval(s.timer);
    s.timer = window.setInterval(() => {
      // holding the platter still while playing slows the record down
      if (performance.now() - s.lastMove > 70 && engine.isPlaying(id)) {
        s.vel *= 0.55;
        jogMove(id, s.vel, 1);
      }
    }, 40);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!held) return;
    const s = st.current;
    const a = angleOf(e, e.currentTarget);
    let d = a - s.last;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    s.last = a;
    const dt = Math.max(0.004, (e.timeStamp - s.lastT) / 1000);
    s.lastT = e.timeStamp;
    s.lastMove = performance.now();
    const deltaSec = (d / (2 * Math.PI)) * REV_SEC;
    s.vel = s.vel * 0.5 + (deltaSec / dt) * 0.5;
    if (engine.isPlaying(id)) jogMove(id, s.vel, 1);
    else jogMove(id, deltaSec, dt);
  };
  const up = () => {
    setHeld(false);
    window.clearInterval(st.current.timer);
    jogEnd(id);
  };

  const inner = size - 26;
  const label = size * 0.4;
  return (
    <div
      className="relative touch-none select-none"
      style={{ width: size, height: size, cursor: status === "ready" ? (held ? "grabbing" : "grab") : "default" }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <svg width={size} height={size} className="pointer-events-none absolute inset-0">
        <circle cx={size / 2} cy={size / 2} r={size / 2 - 5} fill="#0b0b0d" stroke="#232328" strokeWidth={1} />
        <circle cx={size / 2} cy={size / 2} r={size / 2 - 5} fill="none" stroke="#1c1c20" strokeWidth={4} />
        <circle
          ref={ring}
          cx={size / 2}
          cy={size / 2}
          r={size / 2 - 5}
          fill="none"
          stroke={color}
          strokeWidth={4}
          strokeDasharray={circ}
          strokeDashoffset={circ}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ filter: `drop-shadow(0 0 3px ${color}88)` }}
        />
      </svg>
      <div
        ref={platter}
        className="absolute rounded-full"
        style={{
          left: 13,
          top: 13,
          width: inner,
          height: inner,
          background:
            "repeating-radial-gradient(circle at center, #151518 0px, #151518 2px, #101012 2px, #101012 4px)",
          boxShadow: `inset 0 0 0 2px #26262b, inset 0 0 24px rgba(0,0,0,.85), 0 0 0 1px ${held ? color : "#050506"}`,
        }}
      >
        {/* position marker */}
        <div className="absolute left-1/2 top-[5px] h-[14px] w-[3px] -translate-x-1/2 rounded-full" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
        {/* centre label */}
        <div
          className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full border border-black"
          style={{ width: label, height: label, background: "#1b1b1f", boxShadow: "0 0 0 3px #202024" }}
        >
          {art ? (
            <img src={art} alt="" className="h-full w-full object-cover" draggable={false} />
          ) : (
            <span className="mono text-[26px] font-bold" style={{ color: `${color}cc` }}>
              {id + 1}
            </span>
          )}
          <div className="absolute h-[7px] w-[7px] rounded-full bg-[#0a0a0b] ring-1 ring-[#3a3a40]" />
        </div>
      </div>
    </div>
  );
}

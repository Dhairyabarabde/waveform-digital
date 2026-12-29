import { useState } from "react";
import { signIn, signUp } from "../lib/auth";

export function AuthModal({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "signup") {
        const result = await signUp(email, password, name);
        setMessage(result.confirmationRequired
          ? "Account created. Check your email to confirm it, then sign in."
          : "Account created. You're signed in.");
        if (!result.confirmationRequired) onClose();
      } else {
        await signIn(email, password);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-[390px] rounded-md border border-line bg-[#111113] p-6 shadow-2xl">
        <div className="mb-5 flex items-start justify-between">
          <div>
            <div className="text-[15px] font-bold tracking-[0.2em] text-white">WAVEFORM</div>
            <div className="mt-1 cap">YOUR LIBRARY, EVERYWHERE</div>
          </div>
          <button type="button" onClick={onClose} className="text-lg text-mute hover:text-white" aria-label="Close">×</button>
        </div>
        <div className="mb-4 flex gap-2 border-b border-line2 pb-3">
          <button type="button" onClick={() => { setMode("signin"); setMessage(""); setError(""); }} className={`text-[11px] font-semibold tracking-wider ${mode === "signin" ? "text-amber" : "text-mute"}`}>SIGN IN</button>
          <span className="text-dim">/</span>
          <button type="button" onClick={() => { setMode("signup"); setMessage(""); setError(""); }} className={`text-[11px] font-semibold tracking-wider ${mode === "signup" ? "text-amber" : "text-mute"}`}>CREATE ACCOUNT</button>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-3">
          {mode === "signup" && (
            <label className="flex flex-col gap-1.5">
              <span className="cap">DISPLAY NAME</span>
              <input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className="h-10 rounded border border-line bg-[#09090a] px-3 text-sm text-white outline-none focus:border-amber/70" placeholder="Your name" />
            </label>
          )}
          <label className="flex flex-col gap-1.5">
            <span className="cap">EMAIL</span>
            <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className="h-10 rounded border border-line bg-[#09090a] px-3 text-sm text-white outline-none focus:border-amber/70" placeholder="you@example.com" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="cap">PASSWORD</span>
            <input required type="password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} className="h-10 rounded border border-line bg-[#09090a] px-3 text-sm text-white outline-none focus:border-amber/70" placeholder="At least 6 characters" />
          </label>
          {error && <p role="alert" className="text-[11px] text-[#ff8c7a]">{error}</p>}
          {message && <p role="status" className="text-[11px] text-[#8fd7ad]">{message}</p>}
          <button disabled={busy} className="mt-2 h-10 rounded border border-amber/50 bg-amber/10 text-[11px] font-bold tracking-[0.16em] text-amber hover:bg-amber/15 disabled:opacity-50">
            {busy ? "PLEASE WAIT…" : mode === "signup" ? "CREATE ACCOUNT" : "SIGN IN"}
          </button>
        </form>
        <p className="mt-4 text-[10px] leading-relaxed text-dim">Your personal music stays private to your account. Published Common Library tracks are shared with all users.</p>
      </div>
    </div>
  );
}

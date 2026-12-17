/**
 * WAVEFORM analysis core.
 *
 * Pure DSP, no DOM / worker globals so it can run in a Web Worker (and in Node for testing).
 * Everything here is computed from the decoded audio – nothing is simulated:
 *
 *  - waveform: 200 bins/s, peak + 3 band envelopes (one-pole splits at 200 Hz / 2.5 kHz)
 *  - tempo:    log-compressed spectral flux onset envelope -> autocorrelation (with tempo prior)
 *              -> fine tuning by folding the onset envelope on candidate periods (comb scoring)
 *  - grid:     beat phase from the fold peak, downbeat from low-band flux + energy novelty
 *  - key:      16k-point chromagram + Krumhansl-Schmuckler profiles
 *  - structure: bar-level loudness -> intro / outro / breakdowns / build + drop events
 */
import type { IntensityEvent, KeyResult, Section, TrackAnalysis, Zone } from "../types";

export const ANALYSIS_VERSION = 1;

type Arr = Float32Array | Float64Array;
export type ProgressFn = (value: number, stage: string) => void;

const BPS = 200; // waveform bins per second
/** onset frame time calibration: fraction of the FFT window by which a detected onset trails the frame start */
const ONSET_CAL = 0.62;

function makeFFT(n: number) {
  const levels = Math.round(Math.log2(n));
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  return (re: Arr, im: Arr) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        const tr = re[i];
        re[i] = re[j];
        re[j] = tr;
        const ti = im[i];
        im[i] = im[j];
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const l = j + half;
          const tre = re[l] * cos[k] + im[l] * sin[k];
          const tim = -re[l] * sin[k] + im[l] * cos[k];
          re[l] = re[j] - tre;
          im[l] = im[j] - tim;
          re[j] += tre;
          im[j] += tim;
        }
      }
    }
  };
}

function percentile(arr: ArrayLike<number>, p: number): number {
  const s = Array.from(arr).sort((a, b) => a - b);
  if (!s.length) return 0;
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

const KEY_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

function detectKey(x: Float32Array, sr: number, startS: number, endS: number): KeyResult | null {
  const N = 16384;
  const s0 = Math.floor(startS * sr);
  const s1 = Math.min(x.length, Math.floor(endS * sr)) - N;
  if (s1 <= s0) return null;
  const fft = makeFFT(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const nFrames = Math.max(1, Math.min(90, Math.floor((s1 - s0) / (N / 2)) + 1));
  const kLo = Math.ceil((65 * N) / sr);
  const kHi = Math.min(N / 2 - 1, Math.floor((2100 * N) / sr));
  const pcOf = new Int8Array(kHi + 1).fill(-1);
  for (let k = kLo; k <= kHi; k++) {
    const f = (k * sr) / N;
    const midi = 69 + 12 * Math.log2(f / 440);
    const r = Math.round(midi);
    if (Math.abs(midi - r) < 0.38) pcOf[k] = ((r % 12) + 12) % 12;
  }
  const chroma = new Float64Array(12);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let f = 0; f < nFrames; f++) {
    const off = nFrames === 1 ? s0 : s0 + Math.floor((f * (s1 - s0)) / (nFrames - 1));
    for (let i = 0; i < N; i++) {
      re[i] = x[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = kLo; k <= kHi; k++) {
      const pc = pcOf[k];
      if (pc < 0) continue;
      chroma[pc] += Math.sqrt(Math.sqrt(re[k] * re[k] + im[k] * im[k]));
    }
  }
  let total = 0;
  for (let i = 0; i < 12; i++) total += chroma[i];
  if (total <= 0) return null;
  const scores: { r: number; tonic: number; minor: boolean }[] = [];
  const prof = new Float64Array(12);
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const minor of [false, true]) {
      const base = minor ? KS_MINOR : KS_MAJOR;
      for (let pc = 0; pc < 12; pc++) prof[pc] = base[(pc - tonic + 12) % 12];
      scores.push({ r: pearson(chroma, prof), tonic, minor });
    }
  }
  scores.sort((a, b) => b.r - a.r);
  const best = scores[0];
  const second = scores[1];
  const confidence = Math.max(0, Math.min(1, (best.r - 0.3) / 0.5));
  const margin = best.r - second.r;
  const camelot = (best.minor ? CAMELOT_MINOR : CAMELOT_MAJOR)[best.tonic] + (best.minor ? "A" : "B");
  return {
    name: `${KEY_NAMES[best.tonic]} ${best.minor ? "minor" : "major"}`,
    camelot,
    confidence,
    uncertain: best.r < 0.55 || margin < 0.04,
  };
}

export function analyzeSamples(samples: Float32Array, sampleRate: number, progress: ProgressFn = () => {}): TrackAnalysis {
  const tStart = Date.now();
  const duration = samples.length / sampleRate;
  progress(0.02, "WAVEFORM");

  // ---------------------------------------------------------------- 1. waveform + power bins
  const nBins = Math.max(1, Math.ceil(duration * BPS));
  const binLen = sampleRate / BPS;
  const pk = new Float32Array(nBins);
  const bl = new Float32Array(nBins);
  const bm = new Float32Array(nBins);
  const bh = new Float32Array(nBins);
  const pw = new Float32Array(nBins);
  const aLow = 1 - Math.exp((-2 * Math.PI * 200) / sampleRate);
  const aMid = 1 - Math.exp((-2 * Math.PI * 2500) / sampleRate);
  let l1 = 0;
  let l2 = 0;
  for (let b = 0; b < nBins; b++) {
    const i0 = Math.floor(b * binLen);
    const i1 = Math.min(samples.length, Math.floor((b + 1) * binLen));
    let mp = 0;
    let ml = 0;
    let mm = 0;
    let mh = 0;
    let sq = 0;
    for (let i = i0; i < i1; i++) {
      const x = samples[i];
      l1 += aLow * (x - l1);
      l2 += aMid * (x - l2);
      const lw = l1;
      const md = l2 - l1;
      const hg = x - l2;
      const ax = x < 0 ? -x : x;
      const al = lw < 0 ? -lw : lw;
      const am = md < 0 ? -md : md;
      const ah = hg < 0 ? -hg : hg;
      if (ax > mp) mp = ax;
      if (al > ml) ml = al;
      if (am > mm) mm = am;
      if (ah > mh) mh = ah;
      sq += x * x;
    }
    pk[b] = mp;
    bl[b] = ml;
    bm[b] = mm;
    bh[b] = mh;
    pw[b] = sq / Math.max(1, i1 - i0);
  }
  let globalPeak = 0;
  for (let b = 0; b < nBins; b++) if (pk[b] > globalPeak) globalPeak = pk[b];
  const q = (src: Float32Array) => {
    const out = new Uint8Array(nBins);
    const sc = globalPeak > 0 ? 255 / globalPeak : 0;
    for (let b = 0; b < nBins; b++) out[b] = Math.min(255, Math.round(src[b] * sc));
    return out;
  };
  const waveform = { binsPerSecond: BPS, peak: q(pk), low: q(bl), mid: q(bm), high: q(bh) };
  const peakDb = 20 * Math.log10(Math.max(globalPeak, 1e-6));

  // ---------------------------------------------------------------- 2. silence / audible range
  const BLOCK = 20; // 100 ms
  const nBlocks = Math.floor(nBins / BLOCK);
  const blockDb = new Float32Array(nBlocks);
  for (let j = 0; j < nBlocks; j++) {
    let s = 0;
    for (let i = 0; i < BLOCK; i++) s += pw[j * BLOCK + i];
    blockDb[j] = 10 * Math.log10(s / BLOCK + 1e-12);
  }
  let firstB = 0;
  while (firstB < nBlocks && blockDb[firstB] < -50) firstB++;
  let lastB = nBlocks - 1;
  while (lastB > firstB && blockDb[lastB] < -50) lastB--;
  let audioStart = firstB < nBlocks ? firstB * 0.1 : 0;
  let audioEnd = firstB < nBlocks ? Math.min(duration, (lastB + 1) * 0.1) : duration;
  if (audioEnd - audioStart < 1) {
    audioStart = 0;
    audioEnd = duration;
  }
  const silences: Section[] = [];
  {
    let runStart = -1;
    for (let j = 0; j <= nBlocks; j++) {
      const silent = j < nBlocks && blockDb[j] < -55;
      if (silent && runStart < 0) runStart = j;
      if (!silent && runStart >= 0) {
        if (j - runStart >= 15) silences.push({ type: "silence", start: runStart * 0.1, end: j * 0.1, detected: true });
        runStart = -1;
      }
    }
  }
  progress(0.08, "ONSETS");

  // ---------------------------------------------------------------- 3. onset envelope (spectral flux)
  const factor = Math.max(1, Math.round(sampleRate / 22050));
  const sr2 = sampleRate / factor;
  const n2 = Math.floor(samples.length / factor);
  const x2 = new Float32Array(n2);
  for (let i = 0; i < n2; i++) {
    let s = 0;
    for (let j = 0; j < factor; j++) s += samples[i * factor + j];
    x2[i] = s / factor;
  }
  const N = 1024;
  const H = 256;
  const fft = makeFFT(N);
  const hann = new Float64Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const nF = Math.max(0, Math.floor((n2 - N) / H) + 1);
  const flux = new Float32Array(nF);
  const lowFlux = new Float32Array(nF);
  const prev = new Float32Array(N / 2);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const kMax = Math.min(N / 2 - 1, Math.floor((12000 * N) / sr2));
  const kLow = Math.max(2, Math.floor((250 * N) / sr2));
  for (let f = 0; f < nF; f++) {
    const off = f * H;
    for (let i = 0; i < N; i++) {
      re[i] = x2[off + i] * hann[i];
      im[i] = 0;
    }
    fft(re, im);
    let sum = 0;
    let sumLow = 0;
    for (let k = 1; k <= kMax; k++) {
      const m = Math.log(1 + (100 * Math.sqrt(re[k] * re[k] + im[k] * im[k])) / N);
      const d = m - prev[k];
      prev[k] = m;
      if (f > 0 && d > 0) {
        sum += d;
        if (k <= kLow) sumLow += d;
      }
    }
    flux[f] = sum;
    lowFlux[f] = sumLow;
    if ((f & 2047) === 0) progress(0.08 + 0.4 * (f / nF), "ONSETS");
  }
  const frameRate = sr2 / H;
  const frameTime = (i: number) => (i * H + ONSET_CAL * N) / sr2;

  // detrend: subtract local mean (+/- 0.45 s), half-wave rectify, normalise to mean 1
  const onset = new Float32Array(nF);
  {
    const pre = new Float64Array(nF + 1);
    for (let i = 0; i < nF; i++) pre[i + 1] = pre[i] + flux[i];
    const w = Math.max(2, Math.round(frameRate * 0.45));
    let tot = 0;
    for (let i = 0; i < nF; i++) {
      const a = Math.max(0, i - w);
      const b = Math.min(nF, i + w + 1);
      const m = (pre[b] - pre[a]) / (b - a);
      const v = Math.max(0, flux[i] - m);
      onset[i] = v;
      tot += v;
    }
    const mean = tot / Math.max(1, nF) || 1;
    for (let i = 0; i < nF; i++) onset[i] /= mean;
  }
  progress(0.5, "TEMPO");

  // ---------------------------------------------------------------- 4. tempo
  let bpm = 120;
  let beatPeriod = 0.5;
  let firstBeat = 0;
  let bpmConfidence = 0;
  let bpmUncertain = true;
  let beatsOk = nF > frameRate * 8;
  let P = (frameRate * 60) / 120;
  let phaseFrames = 0;

  const foldBuf = new Float64Array(4096);
  const smBuf = new Float64Array(4096);
  const KERN = [1, 2, 3, 4, 3, 2, 1];
  const fold = (Pf: number, i0: number, i1: number) => {
    const nb = Math.min(4000, Math.max(24, Math.round(Pf * 3)));
    foldBuf.fill(0, 0, nb);
    const scale = nb / Pf;
    let total = 0;
    for (let i = i0; i < i1; i++) {
      const ph = i - Math.floor(i / Pf) * Pf;
      let b = (ph * scale) | 0;
      if (b >= nb) b = nb - 1;
      foldBuf[b] += onset[i];
      total += onset[i];
    }
    let best = 0;
    let bi = 0;
    for (let b = 0; b < nb; b++) {
      let s = 0;
      for (let j = 0; j < 7; j++) s += KERN[j] * foldBuf[(b + j - 3 + nb) % nb];
      s /= 16;
      smBuf[b] = s;
      if (s > best) {
        best = s;
        bi = b;
      }
    }
    // centroid refinement
    let cw = 0;
    let cs = 0;
    for (let j = -3; j <= 3; j++) {
      const v = smBuf[(bi + j + nb) % nb];
      cw += v;
      cs += v * j;
    }
    const shift = cw > 0 ? cs / cw : 0;
    const phase = (((bi + 0.5 + shift) / nb) * Pf + Pf) % Pf;
    // concentration: mass within +/- 1 frame of the peak
    let near = 0;
    const span = Math.ceil(nb / Pf);
    for (let j = -span; j <= span; j++) near += foldBuf[(bi + j + nb * 4) % nb];
    return { score: total > 0 ? (best * nb) / total : 0, phase, conc: total > 0 ? near / total : 0 };
  };

  if (beatsOk) {
    const minBpm = 65;
    const maxBpm = 185;
    const lMin = Math.floor((frameRate * 60) / maxBpm);
    const lMax = Math.ceil((frameRate * 60) / minBpm);
    const maxLag = Math.min(lMax * 4 + 2, nF - 2);
    // centred onset for autocorrelation
    const c = new Float32Array(nF);
    let cm = 0;
    for (let i = 0; i < nF; i++) cm += onset[i];
    cm /= nF;
    let ac0 = 0;
    for (let i = 0; i < nF; i++) {
      c[i] = onset[i] - cm;
      ac0 += c[i] * c[i];
    }
    ac0 = ac0 / nF || 1;
    const ac = new Float64Array(maxLag + 1);
    for (let L = 1; L <= maxLag; L++) {
      let s = 0;
      for (let i = 0; i + L < nF; i++) s += c[i] * c[i + L];
      ac[L] = s / (nF - L) / ac0;
    }
    let bestL = lMin;
    let bestS = -Infinity;
    for (let L = lMin; L <= lMax; L++) {
      const b = (frameRate * 60) / L;
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(b / 122) / 0.85, 2));
      const s = (ac[L] + 0.5 * (ac[2 * L] ?? 0) + 0.25 * (ac[4 * L] ?? 0)) * (0.35 + 0.65 * prior);
      if (s > bestS) {
        bestS = s;
        bestL = L;
      }
    }
    progress(0.62, "TEMPO");
    // stage A: coarse comb search around the autocorrelation peak
    let bestRatio = 1;
    let bestScore = -1;
    for (let d = -0.045; d <= 0.045; d += 0.0005) {
      const r = fold(bestL * (1 + d), 0, nF);
      if (r.score > bestScore) {
        bestScore = r.score;
        bestRatio = 1 + d;
      }
    }
    // stage B: fine search
    const centre = bestRatio;
    for (let d = -0.0015; d <= 0.0015; d += 0.00005) {
      const r = fold(bestL * (centre + d), 0, nF);
      if (r.score > bestScore) {
        bestScore = r.score;
        bestRatio = centre + d;
      }
    }
    P = bestL * bestRatio;
    let bpmRaw = (frameRate * 60) / P;
    // snap to an integer BPM when the grid is just as good (very common for produced music)
    const snapped = Math.round(bpmRaw);
    if (Math.abs(snapped - bpmRaw) < 0.12) {
      const Ps = (frameRate * 60) / snapped;
      const rs = fold(Ps, 0, nF);
      if (rs.score >= bestScore * 0.985) {
        P = Ps;
        bpmRaw = snapped;
      }
    }
    const fin = fold(P, 0, nF);
    phaseFrames = fin.phase;
    // stability: compare phase in first and last third
    const third = Math.floor(nF / 3);
    const pa = fold(P, 0, third).phase;
    const pb = fold(P, nF - third, nF).phase;
    let dph = pb - pa;
    dph = dph - Math.round(dph / P) * P;
    const stable = Math.abs(dph) < 2.5;
    const expected = 2 / P;
    bpmConfidence = Math.max(0, Math.min(1, (fin.conc - expected - 0.03) / 0.25));
    if (!stable) bpmConfidence *= 0.6;
    bpmUncertain = bpmConfidence < 0.4;
    bpm = (frameRate * 60) / P;
    beatPeriod = 60 / bpm;
    const tFirst = frameTime(phaseFrames);
    firstBeat = ((tFirst % beatPeriod) + beatPeriod) % beatPeriod;
  } else {
    beatsOk = false;
    bpm = 120;
    beatPeriod = 0.5;
    bpmConfidence = 0;
    bpmUncertain = true;
  }
  progress(0.72, "GRID");

  // ---------------------------------------------------------------- 5. downbeat
  const cumPow = new Float64Array(nBins + 1);
  for (let i = 0; i < nBins; i++) cumPow[i + 1] = cumPow[i] + pw[i];
  const meanPow = (t0: number, t1: number) => {
    const a = Math.max(0, Math.min(nBins, Math.round(t0 * BPS)));
    const b = Math.max(a + 1, Math.min(nBins, Math.round(t1 * BPS)));
    return (cumPow[b] - cumPow[a]) / (b - a);
  };
  const lowSum = [0, 0, 0, 0];
  const novSum = [0, 0, 0, 0];
  const nBeats = Math.max(0, Math.floor((duration - firstBeat) / beatPeriod));
  for (let k = 2; k < nBeats - 2; k++) {
    const tk = firstBeat + k * beatPeriod;
    const idx = Math.round((tk * sr2 - ONSET_CAL * N) / H);
    let s = 0;
    for (let j = -1; j <= 1; j++) s += lowFlux[idx + j] ?? 0;
    const before = meanPow(tk - beatPeriod * 0.92, tk - 0.02);
    const after = meanPow(tk + 0.02, tk + beatPeriod * 0.92);
    // only real structural changes (> 1.5 dB step) count as downbeat evidence
    const nov = Math.max(0, Math.abs(10 * Math.log10((after + 1e-10) / (before + 1e-10))) - 1.5);
    lowSum[k & 3] += s;
    novSum[k & 3] += nov;
  }
  const lowTot = lowSum.reduce((a, b) => a + b, 0) || 1;
  const novTot = novSum.reduce((a, b) => a + b, 0) || 1;
  let downbeatPhase = 0;
  let bestDb = -1;
  const dbScores: number[] = [];
  for (let c = 0; c < 4; c++) {
    const s = lowSum[c] / lowTot + 1.5 * (novSum[c] / novTot);
    dbScores.push(s);
    if (s > bestDb) {
      bestDb = s;
      downbeatPhase = c;
    }
  }
  const dbMean = dbScores.reduce((a, b) => a + b, 0) / 4 || 1;
  const downbeatConfidence = beatsOk ? Math.max(0, Math.min(1, (bestDb / dbMean - 1) / 0.5)) : 0;
  // the grid index of the first beat on a downbeat: firstBeat is k=0. downbeat class c = k & 3 -> firstDownbeat = firstBeat + c*period
  const firstDownbeat = firstBeat + downbeatPhase * beatPeriod;
  progress(0.78, "STRUCTURE");

  // ---------------------------------------------------------------- 6. bars, energy, structure
  const barDur = beatPeriod * 4;
  const nBars = Math.max(0, Math.floor((duration - firstDownbeat) / barDur));
  const barDb = new Float32Array(nBars);
  for (let i = 0; i < nBars; i++) {
    const t0 = firstDownbeat + i * barDur;
    barDb[i] = 10 * Math.log10(meanPow(t0, t0 + barDur) + 1e-12);
  }
  const valid: number[] = [];
  for (let i = 0; i < nBars; i++) {
    const t0 = firstDownbeat + i * barDur;
    if (t0 >= audioStart - barDur * 0.5 && t0 + barDur <= audioEnd + barDur * 0.5) valid.push(i);
  }
  const phraseDur = barDur * 8;
  let phraseBar = 0;
  const sections: Section[] = [];
  const events: IntensityEvent[] = [];
  const zones: Zone[] = [];
  let introEnd = audioStart;
  let outroStart = audioEnd;
  let outroDetected = false;
  let mixInStart = audioStart;
  let mixInEnd = Math.min(audioEnd, audioStart + phraseDur);
  let mixOutStart = Math.max(audioStart, audioEnd - phraseDur * 2);

  const structured = beatsOk && valid.length >= 8;
  if (structured) {
    const vDb = valid.map((i) => barDb[i]);
    const ref = percentile(vDb, 0.75);
    const hi = new Uint8Array(nBars);
    for (const i of valid) hi[i] = barDb[i] >= ref - 4.5 ? 1 : 0;

    // phrase phase: where do energy changes land inside an 8 bar cycle?
    const phScore = new Float64Array(8);
    let novTotal = 0;
    for (const i of valid) {
      if (i < 1) continue;
      const nv = Math.abs(barDb[i] - barDb[i - 1]);
      phScore[i % 8] += nv;
      novTotal += nv;
    }
    let maxPh = 0;
    for (let k = 0; k < 8; k++) maxPh = Math.max(maxPh, phScore[k]);
    const firstAudibleBar = Math.max(0, Math.ceil((audioStart - 0.25 - firstDownbeat) / barDur));
    phScore[firstAudibleBar % 8] += 0.6 * maxPh + 0.0001 * novTotal;
    let bestPh = -1;
    for (let k = 0; k < 8; k++) {
      if (phScore[k] > bestPh) {
        bestPh = phScore[k];
        phraseBar = k;
      }
    }
    const barStart = (i: number) => firstDownbeat + i * barDur;
    const snapPh = (t: number, maxBars: number) => {
      const origin = firstDownbeat + phraseBar * barDur;
      const r = Math.round((t - origin) / phraseDur);
      const cand = origin + r * phraseDur;
      return Math.abs(cand - t) <= maxBars * barDur ? cand : t;
    };

    // first / last sustained high-energy bars
    let firstHi = -1;
    let lastHi = -1;
    for (let v = 0; v < valid.length - 1; v++) {
      if (hi[valid[v]] && hi[valid[v + 1]] && valid[v + 1] === valid[v] + 1) {
        firstHi = valid[v];
        break;
      }
    }
    for (let v = valid.length - 1; v > 0; v--) {
      if (hi[valid[v]] && hi[valid[v - 1]] && valid[v - 1] === valid[v] - 1) {
        lastHi = valid[v];
        break;
      }
    }
    if (firstHi >= 0) {
      const t = snapPh(barStart(firstHi), 2.5);
      introEnd = Math.max(audioStart, t);
      if (introEnd - audioStart < barDur * 2) introEnd = audioStart;
    }
    if (lastHi >= 0) {
      const t = snapPh(barStart(lastHi + 1), 2.5);
      outroStart = Math.min(audioEnd, t);
      outroDetected = audioEnd - outroStart >= barDur * 4;
    }
    const origin = firstDownbeat + phraseBar * barDur;
    if (!outroDetected) {
      // no energy drop at the end: use the last full phrase before the end as a structural outro
      const k = Math.round((audioEnd - barDur * 8 - origin) / phraseDur);
      outroStart = Math.max(audioStart, origin + k * phraseDur);
      if (audioEnd - outroStart < barDur * 4) outroStart = Math.max(audioStart, audioEnd - barDur * 8);
    }

    // breakdowns: >= 4 low energy bars strictly between intro and outro
    {
      let run = -1;
      const iFrom = firstHi >= 0 ? firstHi : 0;
      const iTo = lastHi >= 0 ? lastHi : nBars - 1;
      for (let i = iFrom; i <= iTo + 1; i++) {
        const low = i <= iTo && valid.includes(i) && !hi[i];
        if (low && run < 0) run = i;
        if (!low && run >= 0) {
          if (i - run >= 4) sections.push({ type: "breakdown", start: barStart(run), end: barStart(i), detected: true });
          run = -1;
        }
      }
    }
    if (introEnd > audioStart) sections.push({ type: "intro", start: audioStart, end: introEnd, detected: true });
    sections.push({ type: "outro", start: outroStart, end: audioEnd, detected: outroDetected });

    // intensity events
    const raw: IntensityEvent[] = [];
    for (const i of valid) {
      if (i < 3) continue;
      const m = (barDb[i - 1] + barDb[i - 2] + barDb[i - 3]) / 3;
      const d = barDb[i] - m;
      if (d >= 3.5) raw.push({ time: barStart(i), type: "drop", magnitude: d });
      else if (d <= -4) raw.push({ time: barStart(i), type: "break", magnitude: d });
      if (i + 4 < nBars && barDb[i + 4] - barDb[i] >= 5 && barDb[i + 2] > barDb[i] && barDb[i + 1] >= barDb[i] - 0.5 && !hi[i])
        raw.push({ time: barStart(i), type: "build", magnitude: barDb[i + 4] - barDb[i] });
    }
    raw.sort((a, b) => Math.abs(b.magnitude) - Math.abs(a.magnitude));
    for (const e of raw) {
      if (events.length >= 24) break;
      if (events.some((o) => Math.abs(o.time - e.time) < barDur * 3.5)) continue;
      events.push(e);
    }
    events.sort((a, b) => a.time - b.time);

    // mix-in / mix-out windows
    const mi = origin + Math.ceil((audioStart - 0.25 - origin) / phraseDur) * phraseDur;
    mixInStart = Math.min(mi, audioEnd);
    mixInEnd = Math.min(audioEnd, Math.max(introEnd, mixInStart + phraseDur));
    mixOutStart = outroStart;
  } else if (beatsOk) {
    const origin = firstDownbeat;
    phraseBar = 0;
    const mi = origin + Math.ceil((audioStart - 0.25 - origin) / phraseDur) * phraseDur;
    mixInStart = Math.min(mi, audioEnd);
    mixInEnd = Math.min(audioEnd, mixInStart + phraseDur);
    const k = Math.floor((audioEnd - barDur * 4 - origin) / (barDur * 4));
    mixOutStart = Math.max(audioStart, origin + k * barDur * 4 - barDur * 4);
    outroStart = mixOutStart;
    sections.push({ type: "outro", start: outroStart, end: audioEnd, detected: false });
  } else {
    mixInStart = audioStart;
    mixInEnd = Math.min(audioEnd, audioStart + 20);
    mixOutStart = Math.max(audioStart, audioEnd - 24);
    outroStart = mixOutStart;
    sections.push({ type: "outro", start: outroStart, end: audioEnd, detected: false });
  }
  const phraseOrigin = firstDownbeat + phraseBar * barDur;
  sections.push(...silences);
  sections.sort((a, b) => a.start - b.start);

  zones.push({ kind: "in", start: mixInStart, end: Math.max(mixInStart + barDur, mixInEnd) });
  zones.push({ kind: "out", start: mixOutStart, end: audioEnd });
  for (const s of sections) if (s.type === "breakdown") zones.push({ kind: "break", start: s.start, end: s.end });

  // ---------------------------------------------------------------- 7. loudness / energy rating
  let loudnessDb = -60;
  {
    const vals: number[] = [];
    const from = Math.floor(audioStart * BPS);
    const to = Math.min(nBins, Math.ceil(audioEnd * BPS));
    for (let b = from; b + BLOCK <= to; b += BLOCK) {
      let s = 0;
      for (let i = 0; i < BLOCK; i++) s += pw[b + i];
      vals.push(s / BLOCK);
    }
    vals.sort((a, b) => a - b);
    const keep = vals.slice(Math.floor(vals.length * 0.3));
    if (keep.length) loudnessDb = 10 * Math.log10(keep.reduce((a, b) => a + b, 0) / keep.length + 1e-12);
  }
  let onsetPeaks = 0;
  for (let i = 1; i < nF - 1; i++) if (onset[i] > 1.2 && onset[i] >= onset[i - 1] && onset[i] > onset[i + 1]) onsetPeaks++;
  const onsetRate = nF > 0 ? onsetPeaks / (nF / frameRate) : 0;
  const loudScore = Math.max(0, Math.min(1, (loudnessDb + 24) / 16));
  const crestScore = Math.max(0, Math.min(1, 1 - (peakDb - loudnessDb - 6) / 14));
  const rateScore = Math.max(0, Math.min(1, onsetRate / 4));
  const energy = Math.max(1, Math.min(10, Math.round(1 + 9 * (0.5 * loudScore + 0.25 * crestScore + 0.25 * rateScore))));
  progress(0.85, "KEY");

  // ---------------------------------------------------------------- 8. key
  const key = detectKey(x2, sr2, audioStart, audioEnd);
  progress(0.98, "DONE");

  return {
    version: ANALYSIS_VERSION,
    duration,
    sampleRate,
    bpm,
    bpmConfidence,
    bpmUncertain,
    beatPeriod,
    firstBeat,
    downbeatPhase,
    downbeatConfidence,
    firstDownbeat,
    phraseOrigin,
    key,
    energy,
    loudnessDb,
    peakDb,
    audioStart,
    audioEnd,
    sections,
    events,
    zones,
    mixIn: { start: mixInStart, end: Math.max(mixInStart + barDur, mixInEnd) },
    mixOut: { start: mixOutStart, end: audioEnd, detected: outroDetected },
    introEnd,
    outroStart,
    bars: { start: firstDownbeat, dur: barDur, energyDb: barDb },
    waveform,
    analysisMs: Date.now() - tStart,
  };
}

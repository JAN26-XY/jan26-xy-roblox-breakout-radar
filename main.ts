// Undervisited Radar: rank the next Roblox breakout.
// Model: a game's 30-day outlook = its current level (median of the last
// 3 nonzero days) times a growth multiplier from its log-slope, damped by
// how long the growth has lasted, by fading spikes, and boosted by
// favorites/session quality. Picks are capped per week type, inferred from
// the platform-wide drift of established games; a week that drifts down
// hard is called a no-breakout week and answered with an empty list.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

type Game = {
  id: string; visits: number; favorites: number;
  avg_session_min: number; days_since_release: number;
  daily_visits: number[];
};

// Log-linear slope of values (all > 0 expected; 0 is floored to 1).
function logSlope(v: number[]): number {
  const n = v.length;
  if (n < 2) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const y = Math.log(Math.max(1, v[i]));
    sx += i; sy += y; sxx += i * i; sxy += i * y;
  }
  const den = n * sxx - sx * sx;
  return den === 0 ? 0 : (n * sxy - sx * sy) / den;
}

function median3(a: number, b: number, c: number): number {
  return a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
}

// Predicted total visits after 30 days; -1 means "do not pick".
function predictTotal(g: Game): number {
  const d = g.daily_visits;
  let L = 0;
  for (let i = d.length - 1; i >= 0 && d[i] > 0; i--) L++;
  const tail = L > 0 ? d.slice(d.length - L) : [0];
  const last = tail[tail.length - 1];
  const level = tail.length >= 3
    ? median3(tail[tail.length - 3], tail[tail.length - 2], last)
    : last;
  if (level <= 0) return -1;
  // Single-day jumps that decay are spikes, not growth: cap any jump.
  for (let i = 1; i < tail.length; i++) {
    if (tail[i] > 4 * Math.max(1, tail[i - 1])) return -1;
  }
  const sAll = logSlope(tail);
  const sRec = logSlope(tail.slice(Math.max(0, tail.length - 4)));
  let s: number, mult: number;
  if (L <= 2) {
    // A launch has no trend yet: assume flat growth, half weight.
    s = 0; mult = 0.5;
  } else {
    s = 0.4 * sRec + 0.6 * sAll;
    // Growth seen for only a few days is worth less than 2 weeks of it.
    s *= Math.min(1, L / 10);
    mult = 1;
  }
  if (s < 0) return -1;
  s = Math.min(s, 0.3);
  const peak = Math.max(tail[tail.length - 3] ?? last, tail[tail.length - 2] ?? last, last);
  const decay = last / Math.max(1, peak);
  const fav = g.favorites / Math.max(1, g.visits);
  const q = 1 + 3 * Math.max(0, fav - 0.05)
    + 0.4 * Math.max(0, g.avg_session_min - 12) / 10;
  const v = level * Math.exp(6 * s) * mult * decay * decay * q;
  return g.visits + v * 30;
}

function main(): void {
  let inputPath = process.argv[2];
  let outputPath = process.argv[3];
  if (!inputPath) {
    const inDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
    const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
    const files = readdirSync(inDir).filter((f) => f.endsWith(".in"));
    if (files.length !== 1) throw new Error(`expected 1 input file, found ${files.length}`);
    const id = basename(files[0], ".in");
    inputPath = join(inDir, files[0]);
    outputPath = join(outDir, `${id}.out`);
  }
  const snap = JSON.parse(readFileSync(inputPath, "utf8")) as {
    games: Game[];
  };
  // Week type from established games' drift: last-3-day mean vs first-week mean.
  const ratios: number[] = [];
  for (const g of snap.games) {
    if (g.visits < 25000) continue;
    const d = g.daily_visits;
    const first = d.slice(0, 7).reduce((a, b) => a + b, 0) / 7;
    if (first <= 0) continue;
    ratios.push((d.slice(-3).reduce((a, b) => a + b, 0) / 3) / first);
  }
  ratios.sort((a, b) => a - b);
  const mid = Math.floor(ratios.length / 2);
  const wk = ratios.length
    ? ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2
    : 1;
  let ranked: string[] = [];
  if (wk >= 0.87) {
    const quiet = wk < 0.97, viral = wk >= 1.15;
    const kmax = quiet ? 4 : viral ? 10 : 7;
    const thr = quiet ? 70000 : viral ? 50000 : 65000;
    const scored: [number, string][] = [];
    for (const g of snap.games) {
      if (g.visits >= 25000) continue;
      const tot = predictTotal(g);
      if (tot >= thr) scored.push([tot, g.id]);
    }
    scored.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : 1));
    ranked = scored.slice(0, kmax).map(([, id]) => id);
  }
  mkdirSync(dirname(outputPath!), { recursive: true });
  writeFileSync(outputPath!, JSON.stringify({ ranked }) + "\n");
}

main();

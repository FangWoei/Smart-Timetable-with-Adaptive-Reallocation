import { useEffect } from "react";

// Counts the things the app is waiting for (backend calls) so the LoadingBar
// can show how far along it is. api.js counts every call automatically.
//
// Each task also has an ESTIMATED duration. The estimate is learned: the app
// remembers how long each kind of call took last times (kept in localStorage)
// and the bar fills to match, so the percentage and "about N s left" follow
// real time instead of an arbitrary animation.

const STORE = "star.loadEstimates";
const DEFAULT_MS = 1200;
// First-ever guesses, before the app has learned real timings.
const DEFAULTS = [
  [/\/timetable\/generate/, 12000, "Generating the timetable"],
  [/\/import/, 5000, "Importing your data"],
  [/\/verify/, 2000, "Checking the timetable"],
  [/\/publish/, 2500, "Publishing"],
  [/\/export/, 3000, "Preparing the export"],
  [/\/holidays\/sync/, 3000, "Syncing holidays"],
];

let learned = {};
try {
  learned = JSON.parse(localStorage.getItem(STORE) ?? "{}") || {};
} catch {
  learned = {};
}

/** "POST /timetable/generate" - ids and query strings removed so calls group together. */
export function taskKey(method = "GET", url = "") {
  let path = url;
  try {
    path = new URL(url, "http://x").pathname;
  } catch {
    /* keep as is */
  }
  return `${method.toUpperCase()} ${path.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
}

function guess(key) {
  const hit = DEFAULTS.find(([re]) => re.test(key));
  return {
    ms: learned[key] ?? hit?.[1] ?? DEFAULT_MS,
    label: hit?.[2] ?? "Loading",
  };
}

function learn(key, ms) {
  const old = learned[key];
  // Weighted average, so one slow call does not ruin the estimate
  learned[key] = Math.round(old ? old * 0.6 + ms * 0.4 : ms);
  try {
    localStorage.setItem(STORE, JSON.stringify(learned));
  } catch {
    /* private mode etc.: the estimate just is not remembered */
  }
}

let snapshot = { active: 0, total: 0, done: 0, tasks: [], doneEstMs: 0 };
const listeners = new Set();

function set(next) {
  snapshot = next;
  listeners.forEach((l) => l());
}

export const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getSnapshot = () => snapshot;

let nextId = 1;

/** Call when something starts loading. Returns the function to call when it ends. */
export function startTask(key = "") {
  // A new batch starts when nothing was loading
  const fresh = snapshot.active === 0;
  const { ms, label } = guess(key);
  const task = { id: nextId++, key, label, estMs: ms, startedAt: Date.now() };
  set({
    active: snapshot.active + 1,
    total: fresh ? 1 : snapshot.total + 1,
    done: fresh ? 0 : snapshot.done,
    doneEstMs: fresh ? 0 : snapshot.doneEstMs,
    tasks: fresh ? [task] : [...snapshot.tasks, task],
  });
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    if (key) learn(key, Date.now() - task.startedAt);
    set({
      active: Math.max(0, snapshot.active - 1),
      total: snapshot.total,
      done: snapshot.done + 1,
      doneEstMs: snapshot.doneEstMs + task.estMs,
      tasks: snapshot.tasks.filter((t) => t.id !== task.id),
    });
  };
}

/**
 * How far along the current batch is, from time instead of guesswork.
 * Returns { pct (0-90), secondsLeft, label, overrun }.
 */
export function estimate(snap, now = Date.now()) {
  const activeEst = snap.tasks.reduce((n, t) => n + t.estMs, 0);
  const total = snap.doneEstMs + activeEst || 1;
  let progressed = snap.doneEstMs;
  let left = 0;
  let overrun = false;
  let main = null;
  for (const t of snap.tasks) {
    const elapsed = now - t.startedAt;
    // Never claim a task is finished before it is: stop at 95% of its share
    progressed += Math.min(elapsed, t.estMs * 0.95);
    left = Math.max(left, t.estMs - elapsed);
    if (elapsed > Math.max(t.estMs * 1.5, 4000)) overrun = true;
    if (!main || t.estMs > main.estMs) main = t;
  }
  return {
    pct: Math.min(90, (progressed / total) * 90),
    secondsLeft: Math.max(0, Math.ceil(left / 1000)),
    label: main?.label ?? "Loading",
    overrun,
  };
}

/**
 * For a useEffect that loads something NOT through api.js:
 *   useEffect(() => { const end = startTask(); load().finally(end); }, []);
 * or simply keep the loading on while a flag is true:  useLoadingWhile(busy)
 */
export function useLoadingWhile(on) {
  useEffect(() => {
    if (!on) return undefined;
    return startTask();
  }, [on]);
}

/** Wrap any promise so the bar follows it. */
export async function track(promise) {
  const end = startTask();
  try {
    return await promise;
  } finally {
    end();
  }
}

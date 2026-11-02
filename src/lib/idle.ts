import { invoke } from "@tauri-apps/api/core";

export const IDLE_PAUSE_MIN_MINUTES = 1;
export const IDLE_PAUSE_MAX_MINUTES = 60;
export const DEFAULT_IDLE_PAUSE_MINUTES = 5;

export function clampIdleMinutes(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_IDLE_PAUSE_MINUTES;
  return Math.max(IDLE_PAUSE_MIN_MINUTES, Math.min(IDLE_PAUSE_MAX_MINUTES, Math.round(value)));
}

/** Normalize the value returned by the native idle command. */
export function parseIdleSeconds(raw: unknown): number | null {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/**
 * A session should pause once the machine has been idle for at least the
 * configured number of minutes. Invalid thresholds fall back to the default.
 */
export function shouldPauseForIdle(idleSeconds: number, thresholdMinutes: number): boolean {
  if (!Number.isFinite(idleSeconds) || idleSeconds < 0) return false;
  const minutes = Number.isFinite(thresholdMinutes) && thresholdMinutes > 0
    ? thresholdMinutes
    : DEFAULT_IDLE_PAUSE_MINUTES;
  return idleSeconds >= minutes * 60;
}

/** Credit focus only through the last input, never beyond the planned work block. */
export function idlePauseAt(
  nowMs: number,
  idleSeconds: number,
  startedAtMs: number,
  plannedEndsAtMs?: number | null,
): number {
  const lastInputMs = nowMs - Math.max(0, idleSeconds) * 1000;
  const upper = plannedEndsAtMs == null ? nowMs : Math.min(nowMs, plannedEndsAtMs);
  return Math.max(Math.min(startedAtMs, upper), Math.min(lastInputMs, upper));
}

export function formatIdleDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "不到 1 分钟";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "不到 1 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

/** Read system idle time in seconds; returns null outside Tauri or on unsupported platforms. */
export async function readIdleSeconds(): Promise<number | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return null;
  try {
    return parseIdleSeconds(await invoke<number>("idle_seconds"));
  } catch {
    return null;
  }
}

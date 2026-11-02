import { describe, expect, it } from "vitest";
import {
  DEFAULT_IDLE_PAUSE_MINUTES,
  clampIdleMinutes,
  formatIdleDuration,
  idlePauseAt,
  parseIdleSeconds,
  shouldPauseForIdle,
} from "./idle";

describe("idle pause logic", () => {
  it("pauses only after the configured threshold", () => {
    expect(shouldPauseForIdle(299, 5)).toBe(false);
    expect(shouldPauseForIdle(300, 5)).toBe(true);
    expect(shouldPauseForIdle(600, 5)).toBe(true);
  });

  it("falls back to the default threshold for invalid values", () => {
    expect(shouldPauseForIdle(DEFAULT_IDLE_PAUSE_MINUTES * 60, 0)).toBe(true);
    expect(shouldPauseForIdle(DEFAULT_IDLE_PAUSE_MINUTES * 60 - 1, Number.NaN)).toBe(false);
  });

  it("ignores invalid idle readings", () => {
    expect(shouldPauseForIdle(Number.NaN, 5)).toBe(false);
    expect(shouldPauseForIdle(-1, 5)).toBe(false);
    expect(parseIdleSeconds("42")).toBe(42);
    expect(parseIdleSeconds(-3)).toBeNull();
    expect(parseIdleSeconds("abc")).toBeNull();
  });

  it("clamps the configured minutes", () => {
    expect(clampIdleMinutes(0)).toBe(1);
    expect(clampIdleMinutes(999)).toBe(60);
    expect(clampIdleMinutes(Number.NaN)).toBe(DEFAULT_IDLE_PAUSE_MINUTES);
  });

  it("formats durations for the toast message", () => {
    expect(formatIdleDuration(30)).toBe("不到 1 分钟");
    expect(formatIdleDuration(12 * 60)).toBe("12 分钟");
    expect(formatIdleDuration(75 * 60)).toBe("1 小时 15 分钟");
    expect(formatIdleDuration(120 * 60)).toBe("2 小时");
  });

  it("settles an idle focus at the last input, bounded by its session", () => {
    const minute = 60_000;
    expect(idlePauseAt(7 * minute, 5 * 60, 0, 25 * minute)).toBe(2 * minute);
    expect(idlePauseAt(7 * minute, 10 * 60, 0, 25 * minute)).toBe(0);
    expect(idlePauseAt(30 * minute, 60, 0, 25 * minute)).toBe(25 * minute);
  });
});

import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { availableMonitors } from "@tauri-apps/api/window";
import type { WebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Restore a saved widget position only if it still sits on a real monitor. */
export async function restoreWidgetPosition(
  window: WebviewWindow,
  storageKey: string,
): Promise<void> {
  let saved: { x: number; y: number } | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as
      | { x: number; y: number }
      | null;
  } catch {
    saved = null;
  }
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return;

  try {
    const monitors = await availableMonitors();
    if (monitors.length) {
      const visible = monitors.some((monitor) => {
        const left = monitor.position.x;
        const top = monitor.position.y;
        const right = left + monitor.size.width;
        const bottom = top + monitor.size.height;
        return (
          saved!.x >= left - 80 &&
          saved!.y >= top - 80 &&
          saved!.x < right - 80 &&
          saved!.y < bottom - 80
        );
      });
      if (!visible) {
        localStorage.removeItem(storageKey);
        return;
      }
    }
  } catch {
    // Fall through and apply the saved coordinates.
  }

  try {
    await window.setPosition(new PhysicalPosition(saved.x, saved.y));
  } catch {
    // Ignore invalid legacy window positions.
  }
}

/** Keep a narrow, clickable tab on the nearest screen edge. */
export async function toggleWidgetEdge(window: WebviewWindow, storageKey: string): Promise<"left" | "right" | null> {
  const marker = `${storageKey}.edge`;
  const savedKey = `${storageKey}.before-edge`;
  if (localStorage.getItem(marker)) {
    let saved: { x: number; y: number } | null = null;
    try { saved = JSON.parse(localStorage.getItem(savedKey) ?? "null") as { x: number; y: number } | null; } catch { /* use centered recovery */ }
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) await window.setPosition(new PhysicalPosition(saved.x, saved.y));
    else await window.center();
    localStorage.removeItem(marker);
    return null;
  }
  const position = await window.outerPosition();
  const size = await window.outerSize();
  const monitors = await availableMonitors();
  const monitor = monitors.find((item) => position.x + size.width / 2 >= item.position.x && position.x + size.width / 2 < item.position.x + item.size.width && position.y + size.height / 2 >= item.position.y && position.y + size.height / 2 < item.position.y + item.size.height) ?? monitors[0];
  if (!monitor) throw new Error("找不到显示器，无法收起组件");
  const mid = monitor.position.x + monitor.size.width / 2;
  const side = position.x + size.width / 2 < mid ? "left" : "right";
  const visible = 38;
  const x = side === "left" ? monitor.position.x - size.width + visible : monitor.position.x + monitor.size.width - visible;
  const y = Math.max(monitor.position.y, Math.min(position.y, monitor.position.y + monitor.size.height - size.height));
  localStorage.setItem(savedKey, JSON.stringify({ x: position.x, y: position.y }));
  localStorage.setItem(marker, side);
  try {
    await window.setPosition(new PhysicalPosition(x, y));
  } catch (error) {
    localStorage.removeItem(marker);
    throw error;
  }
  return side;
}

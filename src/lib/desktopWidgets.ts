import { invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import type { DesktopWidgetLayer, DesktopWidgetMode } from "@/types";
import { errorMessage } from "@/lib/errors";
import { useAppStore } from "@/store/app";

/** Show desktop UI according to user preference (does not hide if already open). */
export async function openDesktopWidgets(
  mode: DesktopWidgetMode,
  layer: DesktopWidgetLayer = "bottom",
): Promise<void> {
  try {
    if (mode === "classic") {
      await invoke("show_desktop_widgets", { layer });
    } else {
      await invoke("show_dashboard_strip", { layer });
      await emitTo("widget-dashboard", "widget:layout", "strip");
    }
    useAppStore.getState().setToast(
      mode === "classic" ? "已打开经典桌面组件" : "已打开桌面组件",
    );
  } catch (error) {
    useAppStore.getState().setToast(`桌面组件打开失败：${errorMessage(error, "未知错误")}`);
    throw error;
  }
}

export async function openCalendarWidget(layer: DesktopWidgetLayer = "bottom"): Promise<void> {
  try {
    await invoke("show_calendar_widget", { layer });
    useAppStore.getState().setToast("已打开独立日历");
  } catch (error) {
    useAppStore.getState().setToast(`日历组件打开失败：${errorMessage(error, "未知错误")}`);
  }
}

export async function openDashboardGrid(layer: DesktopWidgetLayer = "bottom"): Promise<void> {
  try {
    await invoke("show_dashboard_strip", { layer });
    await emitTo("widget-dashboard", "widget:layout", "grid");
    useAppStore.getState().setToast("已打开四宫格");
  } catch (error) {
    useAppStore.getState().setToast(`四宫格打开失败：${errorMessage(error, "未知错误")}`);
  }
}

/** Apply layer to currently visible widgets only; do not force-show hidden ones. */
export async function applyVisibleDesktopWidgetLayer(
  layer: DesktopWidgetLayer,
): Promise<void> {
  try {
    await invoke("apply_desktop_widget_layer", { layer });
  } catch (error) {
    useAppStore.getState().setToast(
      `桌面组件层级更新失败：${errorMessage(error, "未知错误")}`,
    );
    throw error;
  }
}

/** Toggle desktop widgets on/off for the sidebar / icon rail entry. */
export async function toggleDesktopWidgets(
  mode: DesktopWidgetMode,
  layer: DesktopWidgetLayer = "bottom",
): Promise<void> {
  try {
    const visible = await invoke<boolean>("toggle_desktop_widgets", { mode, layer });
    useAppStore.getState().setToast(
      visible
        ? mode === "classic"
          ? "已打开经典桌面组件"
          : "已打开桌面仪表盘"
        : "已关闭桌面组件",
    );
  } catch (error) {
    useAppStore.getState().setToast(`桌面组件操作失败：${errorMessage(error, "未知错误")}`);
    throw error;
  }
}

import type { NavId } from "@/types";

export const workspaceModules = {
  knowledge: {
    label: "思序笔记", icon: "memo", home: "notes",
    pages: [
      { id: "notes", label: "笔记", icon: "memo" },
      { id: "memos", label: "备忘录", icon: "memo" },
      { id: "mind-maps", label: "思维导图", icon: "layers" },
      { id: "flowcharts", label: "流程图", icon: "layers" },
    ],
  },
  moments: {
    label: "拾光", icon: "sparkle", home: "daily-reflection",
    pages: [
      { id: "daily-reflection", label: "今日拾光", icon: "today" },
      { id: "moment-timeline", label: "时光线", icon: "review" },
      { id: "inspirations", label: "拾念箱", icon: "memo" },
      { id: "future-letters", label: "拾光变迁", icon: "review" },
      { id: "anniversaries", label: "纪念日", icon: "heart" },
    ],
  },
  ledger: {
    label: "观流账本", icon: "wallet", home: "ledger",
    pages: [
      { id: "ledger", label: "收支总览", icon: "wallet" },
      { id: "ledger-budget", label: "预算", icon: "budget" },
    ],
  },
} as const satisfies Record<string, {
  label: string; icon: string; home: NavId;
  pages: readonly { id: NavId; label: string; icon: string }[];
}>;

export type WorkspaceModuleId = keyof typeof workspaceModules;

export function getWorkspaceModule(nav: NavId): WorkspaceModuleId | undefined {
  return (Object.keys(workspaceModules) as WorkspaceModuleId[])
    .find((id) => workspaceModules[id].pages.some((page) => page.id === nav));
}

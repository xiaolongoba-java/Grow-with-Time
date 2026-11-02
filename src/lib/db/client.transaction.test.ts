import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { withAtomicTransaction } from "./client";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("single-connection database transactions", () => {
  beforeEach(() => vi.resetAllMocks());

  it("uses one transaction id for reads, writes, and commit", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "begin_database_transaction") return "tx-1";
      if (command === "database_transaction_select") return [{ id: "task-1" }];
      if (command === "database_transaction_execute") return { rowsAffected: 1 };
      return undefined;
    });

    const result = await withAtomicTransaction(async (db) => {
      const rows = await db.select<{ id: string }[]>("SELECT id FROM tasks");
      await db.execute("UPDATE tasks SET title=$1 WHERE id=$2", ["完成", rows[0].id]);
      return rows[0].id;
    });

    expect(result).toBe("task-1");
    expect(invoke).toHaveBeenNthCalledWith(1, "begin_database_transaction", { readOnly: false });
    expect(invoke).toHaveBeenNthCalledWith(2, "database_transaction_select", {
      id: "tx-1", sql: "SELECT id FROM tasks", params: [],
    });
    expect(invoke).toHaveBeenNthCalledWith(3, "database_transaction_execute", {
      id: "tx-1", sql: "UPDATE tasks SET title=$1 WHERE id=$2", params: ["完成", "task-1"],
    });
    expect(invoke).toHaveBeenLastCalledWith("end_database_transaction", { id: "tx-1", commit: true });
  });

  it("rolls back after a failed step and allows the next operation", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "begin_database_transaction") return "tx-2";
      if (command === "database_transaction_execute") throw new Error("write failed");
      return undefined;
    });

    await expect(withAtomicTransaction((db) => db.execute("UPDATE tasks SET status='completed'")))
      .rejects.toThrow("write failed");
    expect(invoke).toHaveBeenLastCalledWith("end_database_transaction", { id: "tx-2", commit: false });

    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "begin_database_transaction" ? "tx-3" : undefined);
    await expect(withAtomicTransaction(async () => "ready")).resolves.toBe("ready");
    expect(invoke).toHaveBeenLastCalledWith("end_database_transaction", { id: "tx-3", commit: true });
  });

  it("opens exports as read transactions", async () => {
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "begin_database_transaction" ? "read-1" : undefined);
    await withAtomicTransaction(async () => undefined, "read");
    expect(invoke).toHaveBeenNthCalledWith(1, "begin_database_transaction", { readOnly: true });
  });
});

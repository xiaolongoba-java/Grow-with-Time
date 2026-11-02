import { useState } from "react";
import type { InspirationCollection } from "@/types";

type FilterValue = "all" | "loose" | string;

export function InspirationCollectionFilter({
  collections,
  value,
  onChange,
}: {
  collections: InspirationCollection[];
  value: FilterValue;
  onChange: (value: FilterValue) => void;
}) {
  if (!collections.length && value === "all") return null;
  return (
    <div className="idea-box-bar" role="group" aria-label="按匣查看">
      <span>匣</span>
      <button type="button" className={value === "all" ? "is-active" : ""} onClick={() => onChange("all")}>
        全部
      </button>
      <button type="button" className={value === "loose" ? "is-active" : ""} onClick={() => onChange("loose")}>
        未入匣
      </button>
      {collections.map((box) => (
        <button
          key={box.id}
          type="button"
          className={value === box.id ? "is-active" : ""}
          onClick={() => onChange(box.id)}
        >
          {box.name}
        </button>
      ))}
    </div>
  );
}

export function InspirationCollectionPicker({
  collections,
  value,
  onChange,
  onCreate,
}: {
  collections: InspirationCollection[];
  value: string | null;
  onChange: (id: string | null) => void;
  onCreate: (name: string) => Promise<void> | void;
}) {
  const [name, setName] = useState("");
  const submit = async () => {
    const next = name.trim();
    if (!next) return;
    await onCreate(next);
    setName("");
  };

  return (
    <div className="idea-box-bar is-picker" role="group" aria-label="收入匣">
      <span>收入</span>
      <button type="button" className={!value ? "is-active" : ""} onClick={() => onChange(null)}>
        不入匣
      </button>
      {collections.slice(0, 8).map((box) => (
        <button
          key={box.id}
          type="button"
          className={value === box.id ? "is-active" : ""}
          onClick={() => onChange(box.id)}
        >
          {box.name}
        </button>
      ))}
      <form
        className="idea-box-new"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={24}
          placeholder="新匣名"
          aria-label="新建匣"
        />
        <button type="submit" disabled={!name.trim()}>
          新建
        </button>
      </form>
    </div>
  );
}

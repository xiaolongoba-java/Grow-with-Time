import { addDays } from "@/lib/dates";

export type CalendarEvent = { id: string; title: string; start: string; end: string; allDay: boolean };
export type CalendarEventSlot = { start: number; end: number };

function zonedMs(year: number, month: number, day: number, hour: number, minute: number, second: number, zone?: string): number {
  if (!zone) return new Date(year, month - 1, day, hour, minute, second).getTime();
  const desired = Date.UTC(year, month - 1, day, hour, minute, second);
  try {
    const formatter = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    let guess = desired;
    for (let i = 0; i < 2; i++) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, Number(part.value)]));
      const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
      guess += desired - shown;
    }
    return guess;
  } catch { return new Date(year, month - 1, day, hour, minute, second).getTime(); }
}

function parseDateLine(line: string): { value: string; allDay: boolean } | null {
  const separator = line.indexOf(":");
  if (separator < 0) return null;
  const label = line.slice(0, separator);
  const raw = line.slice(separator + 1).trim();
  const match = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!match) return null;
  const [, y, m, d, h, minute, second, utc] = match;
  if (!h || label.includes("VALUE=DATE")) return { value: `${y}-${m}-${d}`, allDay: true };
  const zone = label.match(/TZID=([^;:]+)/)?.[1];
  const time = utc ? Date.UTC(+y, +m - 1, +d, +h, +(minute ?? 0), +(second ?? 0))
    : zonedMs(+y, +m, +d, +h, +(minute ?? 0), +(second ?? 0), zone);
  return { value: new Date(time).toISOString(), allDay: false };
}

export function parseIcsEvents(source: string): CalendarEvent[] {
  const lines = source.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: CalendarEvent[] = [];
  let block: string[] | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { block = []; continue; }
    if (line === "END:VEVENT") {
      if (!block) continue;
      const get = (name: string) => block!.find((item) => item.startsWith(`${name}:`) || item.startsWith(`${name};`));
      const start = parseDateLine(get("DTSTART") ?? "");
      const parsedEnd = parseDateLine(get("DTEND") ?? "");
      if (start) {
        const title = (get("SUMMARY")?.split(":").slice(1).join(":") ?? "日历事项")
          .replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
        const end = parsedEnd?.value ?? (start.allDay ? addDays(start.value, 1) : new Date(Date.parse(start.value) + 60 * 60 * 1000).toISOString());
        const uid = get("UID")?.split(":").slice(1).join(":") || `${events.length}`;
        events.push({ id: uid, title, start: start.value, end, allDay: start.allDay });
      }
      block = null; continue;
    }
    if (block) block.push(line);
  }
  return events;
}

export function calendarEventSlot(event: CalendarEvent, date: string): CalendarEventSlot | null {
  if (event.allDay) return null;
  const start = new Date(event.start);
  const end = new Date(event.end);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;
  const dateStart = new Date(`${date}T00:00:00`).getTime();
  const dateEnd = new Date(`${addDays(date, 1)}T00:00:00`).getTime();
  if (end.getTime() <= dateStart || start.getTime() >= dateEnd) return null;
  return { start: Math.max(0, (start.getTime() - dateStart) / 60000), end: Math.min(24 * 60, (end.getTime() - dateStart) / 60000) };
}

export function calendarEventOnDay(event: CalendarEvent, date: string): boolean {
  return event.allDay ? event.start <= date && date < event.end
    : calendarEventSlot(event, date) !== null;
}

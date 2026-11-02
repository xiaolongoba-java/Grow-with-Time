import { describe, expect, it } from "vitest";
import { calendarEventOnDay, calendarEventSlot, parseIcsEvents } from "./calendarEvents";
import { localDateKey } from "./growth";

describe("local calendar import", () => {
  it("unfolds events and treats all-day DTEND as exclusive", () => {
    const events = parseIcsEvents("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nSUMMARY:Long\n title\nDTSTART;VALUE=DATE:20261102\nDTEND;VALUE=DATE:20261104\nEND:VEVENT\nEND:VCALENDAR");
    expect(events[0].title).toBe("Longtitle");
    expect(calendarEventOnDay(events[0], "2026-11-03")).toBe(true);
    expect(calendarEventOnDay(events[0], "2026-11-04")).toBe(false);
  });

  it("converts a timed UTC event to the local day", () => {
    const events = parseIcsEvents("BEGIN:VEVENT\nUID:b\nSUMMARY:Meeting\nDTSTART:20261102T090000Z\nDTEND:20261102T100000Z\nEND:VEVENT");
    const localDay = localDateKey(new Date(events[0].start));
    expect(calendarEventSlot(events[0], localDay)).not.toBeNull();
  });

  it("reads TZID wall time without shifting a Shanghai meeting", () => {
    const events = parseIcsEvents("BEGIN:VEVENT\nUID:c\nSUMMARY:Meeting\nDTSTART;TZID=Asia/Shanghai:20261102T090000\nDTEND;TZID=Asia/Shanghai:20261102T100000\nEND:VEVENT");
    expect(events[0].start).toBe("2026-11-02T01:00:00.000Z");
  });
});

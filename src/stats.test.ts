import { describe, expect, it } from "vitest";
import { analyzeExport } from "./stats.ts";
import {
  chat,
  DAY,
  fullExport,
  HOUR,
  messageAt,
  MONDAY_UTC,
  regularMessage,
  serviceMessage,
} from "./testing.ts";

type Input = Parameters<typeof analyzeExport>[0];
type Options = NonNullable<Parameters<typeof analyzeExport>[1]>;

const run = (input: Input, options: Options = {}) => analyzeExport(input, options);
const UTC: Options = { utcOffsetMinutes: 0 };
const SUNDAY_NOON_UTC = MONDAY_UTC + 6 * DAY + 12 * HOUR;

const sum = (slots: Uint32Array): number => slots.reduce((total, n) => total + n, 0);

describe("counting", () => {
  it("counts messages per user and computes shares", () => {
    const stats = run(
      chat([
        regularMessage({ id: 1 }),
        regularMessage({ id: 2 }),
        regularMessage({ id: 3 }),
        regularMessage({ id: 4, from: "Bob", from_id: "user2" }),
      ]),
    );
    expect(stats.totalMessages).toBe(4);
    expect(stats.users.get("user1")?.messages).toBe(3);
    expect(stats.users.get("user1")?.share).toBe(0.75);
    expect(stats.users.get("user2")?.messages).toBe(1);
    expect(stats.users.get("user2")?.share).toBe(0.25);
  });

  it("ignores service messages and messages without from_id", () => {
    const stats = run(
      chat([
        regularMessage(),
        serviceMessage(),
        regularMessage({ from_id: undefined }),
        regularMessage({ from_id: "" }),
      ]),
    );
    expect(stats.totalMessages).toBe(1);
    expect(stats.users.size).toBe(1);
  });

  it("applies the filter", () => {
    const stats = run(chat([regularMessage({ id: 1 }), regularMessage({ id: 2 })]), {
      filter: (message) => message.id !== 2,
    });
    expect(stats.totalMessages).toBe(1);
  });

  it("uses the last non-empty name", () => {
    const stats = run(
      chat([
        regularMessage({ id: 1, from: "Alice" }),
        regularMessage({ id: 2, from: "Alice Cooper" }),
        regularMessage({ id: 3, from: "" }),
      ]),
    );
    expect(stats.users.get("user1")?.name).toBe("Alice Cooper");
  });

  it("handles empty input", () => {
    const stats = run(chat([]));
    expect(stats.totalMessages).toBe(0);
    expect(stats.users.size).toBe(0);
    expect(stats.peakSlot).toBeNull();
    expect(stats.activitySlots).toHaveLength(168);
    expect(sum(stats.activitySlots)).toBe(0);
  });
});

describe("media", () => {
  it("counts media per user and in totals", () => {
    const stats = run(
      chat([
        regularMessage({ id: 1, photo: "photos/a.jpg" }),
        regularMessage({ id: 2, media_type: "sticker" }),
        regularMessage({ id: 3, media_type: "sticker", from: "Bob", from_id: "user2" }),
        regularMessage({ id: 4 }),
      ]),
    );
    expect(stats.mediaTotals.photo).toBe(1);
    expect(stats.mediaTotals.sticker).toBe(2);
    expect(stats.mediaTotals.voice_message).toBe(0);
    expect(stats.users.get("user1")?.media.photo).toBe(1);
    expect(stats.users.get("user1")?.media.sticker).toBe(1);
    expect(stats.users.get("user2")?.media.sticker).toBe(1);
  });

  it("ignores an unknown media_type instead of creating NaN", () => {
    const stats = run(chat([regularMessage({ media_type: "hologram" })]));
    expect(Object.values(stats.mediaTotals).every((n) => n === 0)).toBe(true);
    expect(Object.hasOwn(stats.mediaTotals, "hologram")).toBe(false);
    expect(stats.totalMessages).toBe(1);
  });
});

describe("activity grid", () => {
  it("has 168 slots indexed by dayOfWeek * 24 + hour", () => {
    expect(run(chat([]), UTC).activitySlots).toHaveLength(168);
  });

  it("places Monday 00:00 UTC at slot 24", () => {
    const { activitySlots } = run(chat([messageAt(MONDAY_UTC)]), UTC);
    expect(activitySlots[24]).toBe(1);
    expect(sum(activitySlots)).toBe(1);
  });

  it("places Monday 05:00 UTC at slot 29", () => {
    const { activitySlots } = run(chat([messageAt(MONDAY_UTC + 5 * HOUR)]), UTC);
    expect(activitySlots[29]).toBe(1);
  });

  it("places Sunday 12:00 UTC at slot 12", () => {
    const { activitySlots } = run(chat([messageAt(SUNDAY_NOON_UTC)]), UTC);
    expect(activitySlots[12]).toBe(1);
  });

  it.each([
    [180, 27],
    [-60, 23],
    [330, 29],
  ])("shifts Monday 00:00 UTC by %i minutes into slot %i", (offset, slot) => {
    const { activitySlots } = run(chat([messageAt(MONDAY_UTC)]), { utcOffsetMinutes: offset });
    expect(activitySlots[slot]).toBe(1);
    expect(sum(activitySlots)).toBe(1);
  });

  it("uses the local time zone when no offset is given", () => {
    const local = new Date(2024, 0, 1, 10, 30); // Monday 10:30 local
    const { activitySlots } = run(chat([messageAt(local.getTime() / 1000)]));
    expect(activitySlots[24 + 10]).toBe(1);
  });

  it.each(["", "abc", "99999999999999999999"])(
    "counts a message with date_unixtime %j but keeps it out of the grid",
    (value) => {
      const stats = run(chat([regularMessage({ date_unixtime: value })]), UTC);
      expect(stats.totalMessages).toBe(1);
      expect(sum(stats.activitySlots)).toBe(0);
    },
  );

  it.each([1.5, Number.NaN, 1441, -1441])("rejects utcOffsetMinutes %j", (offset) => {
    expect(() => run(chat([]), { utcOffsetMinutes: offset })).toThrow(RangeError);
  });
});

describe("peak slot", () => {
  it("returns the busiest slot", () => {
    const stats = run(
      chat([
        messageAt(MONDAY_UTC + 5 * HOUR),
        messageAt(MONDAY_UTC + 5 * HOUR + 60),
        messageAt(SUNDAY_NOON_UTC),
      ]),
      UTC,
    );
    expect(stats.peakSlot).toStrictEqual({ dayOfWeek: 1, hour: 5, count: 2 });
  });

  it("takes the lowest index on ties", () => {
    const stats = run(chat([messageAt(MONDAY_UTC + 5 * HOUR), messageAt(SUNDAY_NOON_UTC)]), UTC);
    expect(stats.peakSlot).toStrictEqual({ dayOfWeek: 0, hour: 12, count: 1 });
  });
});

describe("input shapes", () => {
  const a = regularMessage({ id: 1 });
  const b = regularMessage({ id: 2, from: "Bob", from_id: "user2" });

  it("accepts a full export and includes left chats by default", () => {
    const stats = run(fullExport([chat([a])], [chat([b])]));
    expect(stats.totalMessages).toBe(2);
  });

  it("can exclude left chats", () => {
    const stats = run(fullExport([chat([a])], [chat([b])]), { includeLeftChats: false });
    expect(stats.totalMessages).toBe(1);
    expect(stats.users.has("user2")).toBe(false);
  });

  it("accepts an array of chats", () => {
    expect(run([chat([a]), chat([b])]).totalMessages).toBe(2);
  });

  it("accepts an array of messages", () => {
    expect(run([a, b]).totalMessages).toBe(2);
  });
});

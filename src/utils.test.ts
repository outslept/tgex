import { describe, expect, it } from "vitest";
import {
  extractText,
  getMediaKind,
  isFullExport,
  isMediaPathExported,
  isRegularMessage,
  isServiceMessage,
  isSingleChatExport,
  parsePeerId,
  resolveChats,
  resolveMessageBatches,
  resolveMessages,
} from "./utils.ts";
import { chat, fullExport, regularMessage, serviceMessage } from "./testing.ts";

describe("guards", () => {
  it("isSingleChatExport recognizes a chat with a messages array", () => {
    expect(isSingleChatExport(chat([]))).toBe(true);
    expect(isSingleChatExport(fullExport([]))).toBe(false);
    expect(isSingleChatExport({ messages: "nope" })).toBe(false);
    expect(isSingleChatExport([])).toBe(false);
    expect(isSingleChatExport(null)).toBe(false);
    expect(isSingleChatExport("chat")).toBe(false);
  });

  it("isFullExport is true when any known top-level key is present", () => {
    expect(isFullExport(fullExport([]))).toBe(true);
    expect(isFullExport({ contacts: { list: [] } })).toBe(true);
    expect(isFullExport({ personal_information: {} })).toBe(true);
  });

  it("isFullExport is false for chats, arrays, null and unrelated objects", () => {
    expect(isFullExport(chat([]))).toBe(false);
    expect(isFullExport([])).toBe(false);
    expect(isFullExport(null)).toBe(false);
    expect(isFullExport({})).toBe(false);
    expect(isFullExport({ foo: 1 })).toBe(false);
  });

  it("isRegularMessage and isServiceMessage discriminate by type", () => {
    expect(isRegularMessage(regularMessage())).toBe(true);
    expect(isRegularMessage(serviceMessage())).toBe(false);
    expect(isServiceMessage(serviceMessage())).toBe(true);
    expect(isServiceMessage(regularMessage())).toBe(false);
  });
});

describe("resolveChats", () => {
  it("wraps a single chat", () => {
    const single = chat([]);
    expect(resolveChats(single, {})).toStrictEqual([single]);
  });

  it("returns active chats first, then left chats", () => {
    const active = chat([], { id: 1 });
    const left = chat([], { id: 2 });
    expect(resolveChats(fullExport([active], [left]), {})).toStrictEqual([active, left]);
  });

  it("skips left chats when includeLeftChats is false", () => {
    const active = chat([], { id: 1 });
    const left = chat([], { id: 2 });
    expect(resolveChats(fullExport([active], [left]), { includeLeftChats: false })).toStrictEqual([
      active,
    ]);
  });

  it("returns an empty list for an export without chats", () => {
    expect(resolveChats({ contacts: { list: [] } } as never, {})).toStrictEqual([]);
  });
});

describe("resolveMessageBatches and resolveMessages", () => {
  const a = regularMessage({ id: 1 });
  const b = regularMessage({ id: 2 });
  const c = regularMessage({ id: 3 });

  it("batches a single chat as one batch without copying", () => {
    const single = chat([a, b]);
    const batches = resolveMessageBatches(single, {});
    expect(batches).toHaveLength(1);
    expect(batches[0]).toBe(single.messages);
  });

  it("batches a full export per chat", () => {
    const batches = resolveMessageBatches(fullExport([chat([a]), chat([b, c])]), {});
    expect(batches).toStrictEqual([[a], [b, c]]);
  });

  it("batches an array of chats per chat", () => {
    expect(resolveMessageBatches([chat([a]), chat([b])], {})).toStrictEqual([[a], [b]]);
  });

  it("treats an array of messages as one batch", () => {
    expect(resolveMessageBatches([a, b], {})).toStrictEqual([[a, b]]);
  });

  it("resolveMessages flattens all chats in order", () => {
    expect(resolveMessages(fullExport([chat([a]), chat([b, c])]), {})).toStrictEqual([a, b, c]);
  });

  it("resolveMessages returns a single batch as is", () => {
    const single = chat([a, b]);
    expect(resolveMessages(single, {})).toBe(single.messages);
  });

  it("respects includeLeftChats", () => {
    const input = fullExport([chat([a])], [chat([b])]);
    expect(resolveMessages(input, { includeLeftChats: false })).toStrictEqual([a]);
    expect(resolveMessages(input, {})).toStrictEqual([a, b]);
  });
});

describe("extractText", () => {
  it("returns a string as is", () => {
    expect(extractText({ text: "hello" })).toBe("hello");
  });

  it("joins mixed string and entity parts", () => {
    expect(
      extractText({
        text: ["Hello ", { type: "bold", text: "world" }, "!"],
      } as never),
    ).toBe("Hello world!");
  });

  it("falls back to text_entities when text is missing", () => {
    expect(
      extractText({
        text_entities: [
          { type: "plain", text: "foo " },
          { type: "link", text: "bar" },
        ],
      } as never),
    ).toBe("foo bar");
  });

  it("returns an empty string when there is nothing to extract", () => {
    expect(extractText({})).toBe("");
    expect(extractText({ text: "" })).toBe("");
  });
});

describe("getMediaKind", () => {
  it("returns undefined for service messages", () => {
    expect(getMediaKind(serviceMessage({ photo: "photos/a.jpg" }))).toBeUndefined();
  });

  it("returns photo when a photo is present, even with a media_type", () => {
    expect(getMediaKind(regularMessage({ photo: "photos/a.jpg" }))).toBe("photo");
    expect(getMediaKind(regularMessage({ photo: "photos/a.jpg", media_type: "sticker" }))).toBe(
      "photo",
    );
  });

  it("returns media_type otherwise", () => {
    expect(getMediaKind(regularMessage({ media_type: "sticker" }))).toBe("sticker");
    expect(getMediaKind(regularMessage({ media_type: "voice_message" }))).toBe("voice_message");
  });

  it("returns undefined for a plain text message", () => {
    expect(getMediaKind(regularMessage())).toBeUndefined();
  });
});

describe("isMediaPathExported", () => {
  it("accepts a real path", () => {
    expect(isMediaPathExported("photos/a.jpg")).toBe(true);
  });

  it("rejects undefined and empty strings", () => {
    expect(isMediaPathExported(undefined)).toBe(false);
    expect(isMediaPathExported("")).toBe(false);
  });

  it("rejects Telegram placeholders", () => {
    expect(
      isMediaPathExported("(File not included. Change data exporting settings to download.)"),
    ).toBe(false);
    expect(
      isMediaPathExported(
        "(File exceeds maximum size. Change data exporting settings to download.)",
      ),
    ).toBe(false);
  });
});

describe("parsePeerId", () => {
  it.each([
    ["user123456", "user", "123456"],
    ["channel-100123", "channel", "-100123"],
    ["private_channel5", "private_channel", "5"],
    ["user#7", "user", "7"],
    ["  chat 42 ", "chat", "42"],
  ])("parses %j", (raw, type, id) => {
    expect(parsePeerId(raw)).toStrictEqual({ type, id, raw });
  });

  it.each(["", "123", "user", "user-", "user#", "user12a", "us er1"])(
    "returns unknown for %j",
    (raw) => {
      expect(parsePeerId(raw)).toStrictEqual({ type: "unknown", id: raw, raw });
    },
  );
});

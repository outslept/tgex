import type { TelegramChat, TelegramExport, TelegramMessage } from "./types.ts";

export const HOUR = 3600;
export const DAY = 86_400;

/** 2024-01-01T00:00:00Z, a Monday. */
export const MONDAY_UTC = 1_704_067_200;

// Fixtures are intentionally loose: tests override arbitrary fields,
// including invalid ones, so they are cast once here.

/** A regular message from Alice (`user1`) posted at `MONDAY_UTC`. */
export function regularMessage(overrides: Record<string, unknown> = {}): TelegramMessage {
  return {
    id: 1,
    type: "message",
    date: "2024-01-01T00:00:00",
    date_unixtime: String(MONDAY_UTC),
    from: "Alice",
    from_id: "user1",
    text: "hello",
    text_entities: [],
    ...overrides,
  } as unknown as TelegramMessage;
}

/** A regular message posted at the given Unix time (seconds). */
export function messageAt(
  unixSeconds: number,
  overrides: Record<string, unknown> = {},
): TelegramMessage {
  return regularMessage({ date_unixtime: String(unixSeconds), ...overrides });
}

export function serviceMessage(overrides: Record<string, unknown> = {}): TelegramMessage {
  return {
    id: 1,
    type: "service",
    date: "2024-01-01T00:00:00",
    date_unixtime: String(MONDAY_UTC),
    actor: "Alice",
    actor_id: "user1",
    action: "create_group",
    text: "",
    text_entities: [],
    ...overrides,
  } as unknown as TelegramMessage;
}

export function chat(
  messages: readonly TelegramMessage[],
  overrides: Record<string, unknown> = {},
): TelegramChat {
  return {
    name: "Test chat",
    type: "personal_chat",
    id: 1,
    messages,
    ...overrides,
  } as unknown as TelegramChat;
}

/** A full account export with active and (optionally) left chats. */
export function fullExport(
  chats: readonly TelegramChat[],
  leftChats?: readonly TelegramChat[],
): TelegramExport {
  return {
    chats: { about: "", list: chats },
    ...(leftChats === undefined ? {} : { left_chats: { about: "", list: leftChats } }),
  } as unknown as TelegramExport;
}

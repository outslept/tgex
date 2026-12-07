import type {
  MessageEntity,
  MessageText,
  NormalizedMediaKind,
  TelegramChat,
  TelegramExport,
  TelegramFullExport,
  TelegramMessage,
  TelegramRegularMessage,
  TelegramServiceMessage,
} from "./types.ts";

export interface ResolveOptions {
  /** Include `left_chats` when resolving from a full export (default: `true`). */
  includeLeftChats?: boolean | undefined;
}

/** Anything the resolvers and the analyzer accept. */
export type ExportInput = TelegramExport | readonly TelegramChat[] | readonly TelegramMessage[];

/**
 * Shallow check that `data` looks like a single chat export (has a `messages` array).
 * It does not validate the messages themselves.
 */
export function isSingleChatExport(data: unknown): data is TelegramChat {
  return (
    typeof data === "object" && data !== null && "messages" in data && Array.isArray(data.messages)
  );
}

const FULL_EXPORT_KEYS = [
  "chats",
  "left_chats",
  "personal_information",
  "contacts",
  "frequent_contacts",
  "sessions",
  "web_sessions",
  "other_data",
  "profile_pictures",
  "stories",
] as const satisfies readonly (keyof TelegramFullExport)[];

/**
 * Shallow check that `data` looks like a full account export: an object that is not a
 * single chat and has at least one of the known top-level sections.
 */
export function isFullExport(data: unknown): data is TelegramFullExport {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  if (isSingleChatExport(data)) return false;
  return FULL_EXPORT_KEYS.some((key) => key in data);
}

export function isRegularMessage(message: TelegramMessage): message is TelegramRegularMessage {
  return message.type === "message";
}

export function isServiceMessage(message: TelegramMessage): message is TelegramServiceMessage {
  return message.type === "service";
}

function isArrayInput(
  input: ExportInput,
): input is readonly TelegramChat[] | readonly TelegramMessage[] {
  // `Array.isArray` alone does not narrow `readonly` arrays out of a union.
  return Array.isArray(input);
}

function isChatArray(
  list: readonly TelegramChat[] | readonly TelegramMessage[],
): list is readonly TelegramChat[] {
  const first = list[0];
  return first !== undefined && "messages" in first;
}

/**
 * Returns the chats contained in `exportData`.
 *
 * The result may be the export's own array, so treat it as read-only.
 */
export function resolveChats(
  exportData: TelegramExport,
  options?: ResolveOptions,
): readonly TelegramChat[] {
  if (isSingleChatExport(exportData)) {
    return [exportData];
  }
  const chats = exportData.chats?.list ?? [];
  const left = (options?.includeLeftChats ?? true) ? (exportData.left_chats?.list ?? []) : [];
  if (left.length === 0) return chats;
  if (chats.length === 0) return left;
  return [...chats, ...left];
}

/**
 * Returns the message arrays that make up `input`, without copying any message.
 * The arrays are the input's own, so treat them as read-only.
 */
export function resolveMessageBatches(
  input: ExportInput,
  options?: ResolveOptions,
): readonly (readonly TelegramMessage[])[] {
  if (isSingleChatExport(input)) {
    return [input.messages];
  }
  if (isArrayInput(input)) {
    return isChatArray(input) ? input.map((chat) => chat.messages) : [input];
  }
  return resolveChats(input, options).map((chat) => chat.messages);
}

/**
 * Returns all messages of `input` in one array (chats in export order, `left_chats` last).
 *
 * When `input` holds a single message array, that array itself is returned, so treat the
 * result as read-only.
 */
export function resolveMessages(
  input: ExportInput,
  options?: ResolveOptions,
): readonly TelegramMessage[] {
  const batches = resolveMessageBatches(input, options);
  return batches.length === 1 ? (batches[0] ?? []) : batches.flat();
}

function joinParts(parts: readonly (string | MessageEntity)[]): string {
  let out = "";
  for (const part of parts) {
    out += typeof part === "string" ? part : part.text;
  }
  return out;
}

/**
 * Returns the plain text of a message.
 *
 * Uses `text` (a string or a mixed array of strings and entities) and falls back to
 * concatenating `text_entities` when `text` is absent.
 */
export function extractText(message: {
  text?: MessageText | undefined;
  text_entities?: readonly MessageEntity[] | undefined;
}): string {
  const { text, text_entities: entities } = message;
  if (typeof text === "string") return text;
  if (Array.isArray(text)) return joinParts(text);
  return entities === undefined ? "" : joinParts(entities);
}

/**
 * Returns the normalized media kind (`"photo"` or `media_type`) of a regular message.
 * Service messages always give `undefined`.
 */
export function getMediaKind(message: TelegramMessage): NormalizedMediaKind | undefined {
  if (message.type !== "message") return undefined;
  if (message.photo !== undefined) return "photo";
  return message.media_type;
}

declare const exportedMediaPath: unique symbol;

/** A media path that points to a file that is present in the export. */
export type ExportedMediaPath = string & { readonly [exportedMediaPath]: true };

const PLACEHOLDER_PREFIX = "(File ";

/**
 * `true` if `path` points to an exported file rather than being empty or one of Telegram's
 * `(File exceeds maximum size...)` / `(File not included...)` placeholder strings.
 */
export function isMediaPathExported(path: string | undefined): path is ExportedMediaPath {
  return path !== undefined && path !== "" && !path.startsWith(PLACEHOLDER_PREFIX);
}

export interface ParsedPeerId {
  type: string;
  id: string;
  raw: string;
}

const PEER_ID_PATTERN = /^\s*([A-Za-z_]+) *#?(-?\d+)\s*$/;

/**
 * Splits a peer id such as `user123456` or `channel-100123` into its type and numeric id.
 * Anything that does not match gives `{ type: "unknown", id: raw, raw }`.
 * The id stays a string so that large ids never lose precision.
 */
export function parsePeerId(rawPeerId: string): ParsedPeerId {
  const match = PEER_ID_PATTERN.exec(rawPeerId);
  const type = match?.[1];
  const id = match?.[2];
  if (type === undefined || id === undefined) {
    return { type: "unknown", id: rawPeerId, raw: rawPeerId };
  }
  return { type, id, raw: rawPeerId };
}

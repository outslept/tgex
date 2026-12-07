# tgex

Zero-dependency TypeScript utilities and analytics for Telegram Desktop JSON exports (`result.json`).

- Works with a full account export, a single-chat export, an array of chats, or an array of messages.
- Per-user message counts and shares, media counts, and a 7×24 activity grid.
- Helpers for flattening message text, detecting media kinds, and parsing peer ids.

The package needs a runtime with `Object.hasOwn` (ES2022).

## Getting the data

In Telegram Desktop, open **Settings → Advanced → Export Telegram data**, choose **JSON** as the format, and use the resulting `result.json`.

## Usage

```ts
import { readFile } from "node:fs/promises";
import {
  type TelegramExport,
  analyzeExport,
  extractText,
  getMediaKind,
  isMediaPathExported,
  isRegularMessage,
  parsePeerId,
  resolveChats,
  resolveMessages,
} from "tgex";

const data = JSON.parse(await readFile("result.json", "utf8")) as TelegramExport;

// Analytics (works with a full export, a single-chat export, Chat[] or Message[])
const stats = analyzeExport(data, {
  includeLeftChats: false,
  filter: (m) => !m.forwarded_from,
});

stats.totalMessages; // number
stats.mediaTotals.voice_message; // number
stats.peakSlot; // { dayOfWeek: 5, hour: 21, count: 1420 } | null
stats.activitySlots; // Uint32Array(168), index = dayOfWeek * 24 + hour

for (const user of stats.users.values()) {
  user.id; // "user123456"
  user.name; // "Alice"
  user.messages; // 4200
  user.share; // 0.642
  user.media.photo; // 128
}

// Normalization helpers
const chats = resolveChats(data, { includeLeftChats: true });
const messages = resolveMessages(data);

for (const m of messages) {
  const text = extractText(m); // flattens string | (string | MessageEntity)[]
  const kind = getMediaKind(m); // "photo" | "sticker" | "voice_message" | ...

  if (!isRegularMessage(m)) continue;

  const hasFile = isMediaPathExported(m.file); // false for "(File not included...)"

  if (m.from_id) {
    const peer = parsePeerId(m.from_id); // { type: "user", id: "123456", raw: "user123456" }
  }
}
```

## Time zones

`activitySlots` and `peakSlot` are bucketed by day of week and hour. By default the **local time zone of the machine** running the code is used, so the same export can give different grids on different machines.

For reproducible results, pass a fixed offset in minutes east of UTC:

```ts
analyzeExport(data, { utcOffsetMinutes: 0 }); // UTC
analyzeExport(data, { utcOffsetMinutes: 180 }); // UTC+3
analyzeExport(data, { utcOffsetMinutes: -300 }); // UTC-5
```

The offset must be an integer between -1440 and 1440, otherwise a `RangeError` is thrown. A fixed offset is a plain shift and does not follow daylight saving time changes.

## API

```ts
// Analytics
function analyzeExport(input: ExportInput, options?: AnalyzeOptions): ExportStats;
function createMediaCounts(): MediaCounts;

type ExportInput = TelegramExport | readonly TelegramChat[] | readonly TelegramMessage[];

interface ResolveOptions {
  /** Include `left_chats` of a full export. Default: `true`. */
  includeLeftChats?: boolean;
}

interface AnalyzeOptions extends ResolveOptions {
  /** Return `false` to skip a message. Only regular messages are passed. */
  filter?: (message: TelegramRegularMessage) => boolean;
  /** Fixed offset from UTC in minutes. Default: local time zone. */
  utcOffsetMinutes?: number;
}

interface ExportStats {
  totalMessages: number;
  users: Map<string, UserStats>;
  mediaTotals: MediaCounts;
  /** 7 days * 24 hours. Index = dayOfWeek * 24 + hour */
  activitySlots: Uint32Array;
  peakSlot: ActivitySlot | null;
}

interface UserStats {
  id: string;
  name: string;
  messages: number;
  share: number;
  media: MediaCounts;
}

interface MediaCounts {
  photo: number;
  video_message: number;
  video_file: number;
  animation: number;
  voice_message: number;
  audio_file: number;
  sticker: number;
}

interface ActivitySlot {
  dayOfWeek: number; // 0 (Sunday) .. 6 (Saturday)
  hour: number; // 0 .. 23
  count: number;
}

// Utilities
function resolveChats(
  exportData: TelegramExport,
  options?: ResolveOptions,
): readonly TelegramChat[];
function resolveMessages(input: ExportInput, options?: ResolveOptions): readonly TelegramMessage[];
function extractText(message: Pick<TelegramMessage, "text" | "text_entities">): string;
function getMediaKind(message: TelegramMessage): NormalizedMediaKind | undefined;
function isMediaPathExported(path: string | undefined): path is ExportedMediaPath;
function parsePeerId(rawPeerId: string): ParsedPeerId;

// Type guards
function isSingleChatExport(data: unknown): data is TelegramChat;
function isFullExport(data: unknown): data is TelegramFullExport;
function isRegularMessage(message: TelegramMessage): message is TelegramRegularMessage;
function isServiceMessage(message: TelegramMessage): message is TelegramServiceMessage;
```

## Behavior

### Analytics

- Only messages with `type: "message"` and a non-empty `from_id` are counted. Service messages and messages without `from_id` are ignored everywhere, including `totalMessages`.
- `share` is `user.messages / totalMessages`.
- `user.name` is the last non-empty `from` seen while processing. Chats are processed in the order returned by `resolveChats`, so this is not necessarily the chronologically latest name.
- Media is counted with `getMediaKind`. A message with an unrecognized `media_type` is counted as a message but adds nothing to the media counters.
- A message whose `date_unixtime` is empty, not a number, or not a safe integer is counted but left out of `activitySlots`. The sum of the slots can therefore be lower than `totalMessages`.
- When several slots have the same maximum count, `peakSlot` is the one with the lowest index. `peakSlot` is `null` when the grid is empty.

### Resolvers

- `resolveChats` accepts a full export or a single chat. Active chats come first, followed by `left_chats` unless `includeLeftChats` is `false`. A full export without `chats` (for example, contacts only) gives an empty list.
- `resolveMessages` flattens all chats in that order.
- Both functions avoid copying where possible: the result may be the very same array as in the input. Results are `readonly`, so copy before mutating.

### Text and media

- `extractText` returns a string `text` as is, flattens an array `text` of strings and entities, falls back to `text_entities`, and returns `""` if there is nothing to extract.
- `getMediaKind` returns `"photo"` if the message has a `photo`, otherwise its `media_type`. Service messages give `undefined`.
- `isMediaPathExported` is `false` for `undefined`, an empty string, and Telegram's placeholders such as `(File not included. …)` and `(File exceeds maximum size. …)`. On success the path is branded as `ExportedMediaPath`, so it can still be used as a `string`.

### Peer ids

`parsePeerId` splits a raw id such as `user123456`, `channel-100123`, `private_channel5` or `user#7` into a type and a numeric id. The id is kept as a **string**, because Telegram ids can be large. Anything that does not match gives `{ type: "unknown", id: rawPeerId, raw: rawPeerId }`.

## Limitations

- The type guards check only the top-level shape. They are not validators: a malformed message that looks right at the top level passes.
- The whole file is read into memory by `JSON.parse`. Very large exports need enough memory for that.

## Development

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## License

MIT

import type { NormalizedMediaKind, TelegramRegularMessage } from "./types.ts";
import {
  type ExportInput,
  type ResolveOptions,
  getMediaKind,
  resolveMessageBatches,
} from "./utils.ts";

/** Number of messages per media kind. */
export type MediaCounts = { [Kind in NormalizedMediaKind]: number };

export function createMediaCounts(): MediaCounts {
  return {
    photo: 0,
    video_message: 0,
    video_file: 0,
    animation: 0,
    voice_message: 0,
    audio_file: 0,
    sticker: 0,
  };
}

export interface UserStats {
  id: string;
  /** Name from the last processed message that had one. */
  name: string;
  messages: number;
  /** Fraction of all counted messages, from 0 to 1. */
  share: number;
  media: MediaCounts;
}

export interface ActivitySlot {
  /** 0 (Sunday) .. 6 (Saturday) */
  dayOfWeek: number;
  /** 0 .. 23 */
  hour: number;
  count: number;
}

export interface ExportStats {
  /** Counted messages: regular messages with a `from_id` that pass the filter. */
  totalMessages: number;
  /** Per-user statistics keyed by `from_id`. */
  users: Map<string, UserStats>;
  mediaTotals: MediaCounts;
  /**
   * Contiguous 168-element array (7 days * 24 hours).
   * Index = `dayOfWeek * 24 + hour`. Messages with an unusable `date_unixtime` are counted
   * in `totalMessages` but not here, so the sum can be smaller.
   */
  activitySlots: Uint32Array;
  /** The busiest slot (the earliest one on ties), or `null` if there is no activity. */
  peakSlot: ActivitySlot | null;
}

export interface AnalyzeOptions extends ResolveOptions {
  /** Only messages for which this returns `true` are counted. */
  filter?: ((message: TelegramRegularMessage) => boolean) | undefined;
  /**
   * Fixed UTC offset in minutes (an integer from -1440 to 1440, no DST) used for
   * `activitySlots`. When omitted, the local time zone of the running machine is used, so
   * results depend on where the code runs.
   */
  utcOffsetMinutes?: number | undefined;
}

const HOURS_PER_DAY = 24;
const SLOT_COUNT = 7 * HOURS_PER_DAY;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;
const MS_PER_SECOND = 1000;
const MAX_OFFSET_MINUTES = 1440;
// 1970-01-01 was a Thursday (Sunday = 0).
const EPOCH_DAY_OF_WEEK = 4;

function createUserStats(id: string, name: string): UserStats {
  return { id, name, messages: 0, share: 0, media: createMediaCounts() };
}

function toOffsetSeconds(minutes: number | undefined): number | undefined {
  if (minutes === undefined) return undefined;
  if (!Number.isInteger(minutes) || Math.abs(minutes) > MAX_OFFSET_MINUTES) {
    throw new RangeError(
      `utcOffsetMinutes must be an integer between -${MAX_OFFSET_MINUTES} and ${MAX_OFFSET_MINUTES}, got ${String(minutes)}`,
    );
  }
  return minutes * 60;
}

function countMedia(
  message: TelegramRegularMessage,
  userMedia: MediaCounts,
  totals: MediaCounts,
): void {
  const kind = getMediaKind(message);
  // `media_type` comes from JSON: ignore kinds this version does not know about.
  if (kind === undefined || !Object.hasOwn(totals, kind)) return;
  userMedia[kind]++;
  totals[kind]++;
}

function activitySlot(
  unixSec: number,
  offsetSec: number | undefined,
  scratch: Date,
): number | undefined {
  if (!Number.isSafeInteger(unixSec)) return undefined;
  if (offsetSec === undefined) {
    scratch.setTime(unixSec * MS_PER_SECOND);
    const dayOfWeek = scratch.getDay();
    return Number.isNaN(dayOfWeek) ? undefined : dayOfWeek * HOURS_PER_DAY + scratch.getHours();
  }
  const shifted = unixSec + offsetSec;
  const days = Math.floor(shifted / SECONDS_PER_DAY);
  const secondOfDay = shifted - days * SECONDS_PER_DAY;
  const dayOfWeek = (((days + EPOCH_DAY_OF_WEEK) % 7) + 7) % 7;
  return dayOfWeek * HOURS_PER_DAY + Math.floor(secondOfDay / SECONDS_PER_HOUR);
}

/**
 * Computes message, media and activity statistics for any Telegram export structure
 * (full export, single chat, chat array or message array) without copying messages.
 *
 * @throws {RangeError} If `options.utcOffsetMinutes` is not an integer within ±1440.
 */
export function analyzeExport(input: ExportInput, options?: AnalyzeOptions): ExportStats {
  const filter = options?.filter;
  const offsetSec = toOffsetSeconds(options?.utcOffsetMinutes);
  const users = new Map<string, UserStats>();
  const mediaTotals = createMediaCounts();
  const activitySlots = new Uint32Array(SLOT_COUNT);
  const scratch = new Date(0);
  let totalMessages = 0;

  for (const batch of resolveMessageBatches(input, options)) {
    for (const message of batch) {
      if (message.type !== "message") continue;
      const fromId = message.from_id;
      if (!fromId) continue;
      if (filter !== undefined && !filter(message)) continue;

      totalMessages++;

      let user = users.get(fromId);
      if (user === undefined) {
        user = createUserStats(fromId, message.from ?? "");
        users.set(fromId, user);
      } else if (message.from) {
        user.name = message.from;
      }
      user.messages++;
      countMedia(message, user.media, mediaTotals);

      const slot = activitySlot(Number.parseInt(message.date_unixtime, 10), offsetSec, scratch);
      if (slot !== undefined) {
        activitySlots[slot] = (activitySlots[slot] ?? 0) + 1;
      }
    }
  }

  if (totalMessages > 0) {
    for (const user of users.values()) {
      user.share = user.messages / totalMessages;
    }
  }

  let peakIndex = -1;
  let peakCount = 0;
  for (const [index, count] of activitySlots.entries()) {
    if (count > peakCount) {
      peakIndex = index;
      peakCount = count;
    }
  }

  return {
    totalMessages,
    users,
    mediaTotals,
    activitySlots,
    peakSlot:
      peakIndex === -1
        ? null
        : {
            dayOfWeek: Math.floor(peakIndex / HOURS_PER_DAY),
            hour: peakIndex % HOURS_PER_DAY,
            count: peakCount,
          },
  };
}

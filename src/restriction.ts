/**
 * Shared logic of `/mod delay` and `/mod timeout`: reading durations from the
 * command options and checking whether a player may guess right now.
 */
import { ChatInputCommandInteraction, time, TimestampStyles } from "discord.js";
import type Database from "./data/postgres.ts";

type Lang = { obj: { [key: string]: string } };

const MAX_SECONDS = 365 * 24 * 60 * 60;

/**
 * Reads the days, hours, minutes and seconds options as one duration.
 *
 * @param interaction The command with the duration options.
 * @returns The duration in seconds, or null if it is not between one second and
 * 365 days.
 */
export function readDuration(
  interaction: Pick<ChatInputCommandInteraction, "options">,
): number | null {
  const read = (name: string) => interaction.options.getInteger(name) ?? 0;
  const parts = [
    read("days") * 86400,
    read("hours") * 3600,
    read("minutes") * 60,
    read("seconds"),
  ];
  const seconds = parts.reduce((sum, part) => sum + part, 0);
  if (parts.some((part) => part < 0)) return null;
  return seconds >= 1 && seconds <= MAX_SECONDS ? seconds : null;
}

/** Fills the `{user}` and duration placeholders of a localized string. */
export function describeDelay(
  template: string,
  userId: string,
  seconds: number,
): string {
  return template
    .replace("{user}", `<@${userId}>`)
    .replace("{days}", String(Math.floor(seconds / 86400)))
    .replace("{hours}", String(Math.floor(seconds / 3600) % 24))
    .replace("{minutes}", String(Math.floor(seconds / 60) % 60))
    .replace("{seconds}", String(seconds % 60));
}

/** Fills the `{user}` and `{until}` placeholders of a localized string. */
export function describeTimeout(
  template: string,
  userId: string,
  until: number,
): string {
  return template
    .replace("{user}", `<@${userId}>`)
    .replace("{until}", timestamp(until, TimestampStyles.ShortDateTime));
}

/**
 * Checks whether a timeout or delay keeps a player from guessing.
 *
 * @param db The database holding the restrictions.
 * @param guildId The guild the player guesses in.
 * @param channelId The channel of the encounter, whose start the delay counts
 * from.
 * @param userId The guessing player.
 * @param lang The localized strings of the guild.
 * @returns The title and description to show the player, or null if they may
 * guess.
 */
export async function findRestriction(
  db: Pick<Database, "getTimeout" | "getDelay" | "getLastExplore">,
  guildId: string,
  channelId: string,
  userId: string,
  lang: Lang,
): Promise<{ title: string; description: string } | null> {
  const [timeoutUntil, delay] = await Promise.all([
    db.getTimeout(guildId, userId),
    db.getDelay(guildId, userId),
  ]);
  const blocked = (kind: "timeout" | "delay", until: number) => ({
    title: lang.obj[`catch_${kind}_title`],
    description: lang.obj[`catch_${kind}_description`].replace(
      "{until}",
      timestamp(until, TimestampStyles.RelativeTime),
    ),
  });
  if (timeoutUntil !== null) return blocked("timeout", timeoutUntil);
  if (delay !== null) {
    // PostgreSQL returns BIGINT columns as strings.
    const start = Number(await db.getLastExplore(guildId, channelId) ?? 0);
    const until = start + delay * 1000;
    if (until > Date.now()) return blocked("delay", until);
  }
  return null;
}

/** Formats a time so that Discord shows it in each user's own time zone. */
function timestamp(ms: number, style: "f" | "R"): string {
  // Round up, so that the shown time is never too early.
  return time(Math.ceil(ms / 1000), style);
}

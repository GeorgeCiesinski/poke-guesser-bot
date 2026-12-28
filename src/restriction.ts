/**
 * Shared logic of `/mod delay` and `/mod timeout`: reading durations from the
 * command options and checking whether a player may guess right now.
 */
import {
  type APIInteractionDataResolvedGuildMember,
  type APIInteractionGuildMember,
  ChatInputCommandInteraction,
  type GuildMember,
  time,
  TimestampStyles,
} from "discord.js";
import type Database from "./data/postgres.ts";

type Lang = { obj: { [key: string]: string } };

type InteractionMember =
  | GuildMember
  | APIInteractionGuildMember
  | APIInteractionDataResolvedGuildMember
  | null;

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
 * Gets the end of a member's timeout in Discord itself, which moderators set
 * outside of the bot. Discord sends it along with interactions.
 *
 * @param member The member of an interaction or of a user option. Members of
 * uncached guilds are raw API objects.
 * @returns The end in milliseconds, or null when no timeout is running.
 */
export function discordTimeoutEnd(member: InteractionMember): number | null {
  if (!member) return null;
  const until = "communication_disabled_until" in member
    ? Date.parse(member.communication_disabled_until ?? "")
    : (member as GuildMember).communicationDisabledUntilTimestamp;
  // Discord keeps the last timeout of a member after it is over.
  return until && until > Date.now() ? until : null;
}

/**
 * Checks whether a timeout or delay keeps a player from guessing.
 *
 * @param db The database holding the restrictions.
 * @param guildId The guild the player guesses in.
 * @param channelId The channel of the encounter, whose start the delay counts
 * from.
 * @param userId The guessing player.
 * @param member The guessing player as a member, for their Discord timeout.
 * @param lang The localized strings of the guild.
 * @returns The title and description to show the player, or null if they may
 * guess.
 */
export async function findRestriction(
  db: Pick<Database, "getTimeout" | "getDelay" | "getLastExplore">,
  guildId: string,
  channelId: string,
  userId: string,
  member: InteractionMember,
  lang: Lang,
): Promise<{ title: string; description: string } | null> {
  const [botTimeout, delay] = await Promise.all([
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
  // With a timeout in the bot and in Discord, the later end counts.
  const timeoutUntil = Math.max(
    botTimeout ?? 0,
    discordTimeoutEnd(member) ?? 0,
  );
  if (timeoutUntil > 0) return blocked("timeout", timeoutUntil);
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

/**
 * Keeps the bot's global slash commands on Discord in step with the command
 * registry, so operators never have to register them by hand.
 */
import {
  type REST,
  type RESTGetAPIApplicationCommandsResult,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  Routes,
} from "discord.js";
import Commands from "./commands.ts";

/** What {@link syncCommands} did. */
export type SyncResult = "unchanged" | "updated" | "failed";

/** Fields Discord assigns or derives, which the bot never sends. */
const SERVER_FIELDS = new Set([
  "id",
  "application_id",
  "guild_id",
  "version",
  // Deprecated; Discord derives it from `contexts`.
  "dm_permission",
]);

/**
 * Brings a command into the form Discord stores it in, so the bot's copy and
 * Discord's copy compare equal when they mean the same.
 *
 * Discord drops empty and default values (`options: []`, `required: false`,
 * `nsfw: false`, `default_member_permissions: null`) and trims strings. This
 * does the same on both sides, removes the fields only Discord sets, and sorts
 * object keys. Array order is kept, because Discord shows options and choices
 * in their registered order.
 */
export function normalizeCommand(value: unknown): unknown {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(normalizeCommand);
  if (value === null || typeof value !== "object") return value;
  const normalized: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (SERVER_FIELDS.has(key)) continue;
    const field = normalizeCommand((value as Record<string, unknown>)[key]);
    if (
      field === undefined || field === null || field === false ||
      (Array.isArray(field) && field.length === 0) ||
      (typeof field === "object" && !Array.isArray(field) &&
        Object.keys(field as object).length === 0)
    ) {
      continue;
    }
    normalized[key] = field;
  }
  return normalized;
}

/**
 * Whether the commands registered on Discord already match `desired`: the
 * same commands, each equal once both are normalized.
 *
 * @param registered The global commands as Discord's API returns them,
 *   fetched with localizations.
 * @param desired The command definitions the bot should have.
 */
export function commandsMatch(
  registered: readonly object[],
  desired: readonly object[],
): boolean {
  if (registered.length !== desired.length) return false;
  const key = (command: object) => JSON.stringify(normalizeCommand(command));
  const registeredKeys = new Set(registered.map(key));
  return desired.every((command) => registeredKeys.has(key(command)));
}

/**
 * Registers the command registry with Discord if what Discord holds differs.
 *
 * A normal restart makes a single GET request and writes nothing, so it
 * cannot run into Discord's daily limit on command creates. When something
 * differs, one bulk overwrite replaces the whole list, which also removes
 * commands the bot no longer has. Failures are logged and the bot keeps
 * running with the commands Discord already has.
 *
 * @param rest A REST client authorized with the bot token.
 * @param applicationId The bot's application id.
 * @param desired The command definitions; defaults to the bot's registry.
 */
export async function syncCommands(
  rest: Pick<REST, "get" | "put">,
  applicationId: string,
  desired: RESTPostAPIChatInputApplicationCommandsJSONBody[] = Commands
    .getRegisterArray().map((command) => command.toJSON()),
): Promise<SyncResult> {
  const route = Routes.applicationCommands(applicationId);
  try {
    // Without localizations Discord leaves them out, and every localized
    // command would look changed.
    const registered = await rest.get(route, {
      query: new URLSearchParams({ with_localizations: "true" }),
    }) as RESTGetAPIApplicationCommandsResult;
    if (commandsMatch(registered, desired)) {
      console.log(`Slash commands up to date (${desired.length}).`);
      return "unchanged";
    }
    await rest.put(route, { body: desired });
    console.log(`Registered ${desired.length} slash commands with Discord.`);
    return "updated";
  } catch (err) {
    console.error(
      "Could not sync slash commands with Discord; keeping the registered ones:",
      err,
    );
    return "failed";
  }
}

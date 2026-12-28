/**
 * Starts wild Pokemon encounters for `/explore` and lightning rounds.
 */
import {
  ChatInputCommandInteraction,
  Message,
  ModalSubmitInteraction,
} from "discord.js";
import type Database from "./data/postgres.ts";
import { encounterMessage, escapedCard } from "./encounterCard.ts";
import Util from "./util.ts";

type Lang = { obj: { [key: string]: string } };

type Pokemon = {
  id: string;
  names: { name: string; languageName: string }[];
  spriteUrl: string;
  artworkUrl: string;
};

/** How often loading a Pokemon is tried, and the pause after a failure. */
export const LOAD_RETRY = { attempts: 5, delayMs: 1000 };

/** Thrown when no Pokemon could be loaded, for example without PokeAPI. */
export class PokemonUnavailableError extends Error {
  override name = "PokemonUnavailableError";
}

/**
 * Loads a random Pokemon with everything an encounter needs. Tries again when
 * PokeAPI fails or the Pokemon has no names or sprite.
 *
 * @throws {PokemonUnavailableError} When every attempt failed.
 */
export async function loadPokemon(): Promise<Pokemon> {
  let cause: unknown;
  for (let attempt = 1; attempt <= LOAD_RETRY.attempts; attempt++) {
    try {
      const pokemon = await Util.generatePokemon();
      const id = pokemon.url.replace(/.+\/(\d+)\//g, "$1");
      const names = await Util.fetchNames(id);
      if (!names) throw new Error(`no names for Pokemon ${id}`);
      const sprites = await Util.fetchSprite(pokemon.url);
      const spriteUrl = sprites.front_default;
      if (!spriteUrl) throw new Error(`no sprite for Pokemon ${id}`);
      // Some Pokemon have no official artwork.
      const artworkUrl = sprites.other?.official_artwork?.front_default ??
        spriteUrl;
      return { id, names, spriteUrl, artworkUrl };
    } catch (err) {
      cause = err;
      console.warn(
        `Loading a Pokemon failed (${attempt}/${LOAD_RETRY.attempts}):`,
        err,
      );
      if (attempt < LOAD_RETRY.attempts) {
        await new Promise((resolve) => setTimeout(resolve, LOAD_RETRY.delayMs));
      }
    }
  }
  throw new PokemonUnavailableError("could not load a Pokemon", { cause });
}

/**
 * Ends the card of a channel's encounter that nobody caught, so that its
 * button can't be used for a later one.
 */
export async function endEncounterCard(
  interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
  db: Database,
  lang: Lang,
) {
  const guildId = interaction.guildId!;
  const channelId = interaction.channelId!;
  const messageId = await db.getEncounterMessage(guildId, channelId);
  if (!messageId) return;
  await db.unsetEncounterMessage(guildId, channelId);
  try {
    await interaction.channel?.messages.edit(messageId, escapedCard(lang));
  } catch (err) {
    // For example deleted by a mod. That must not stop the next encounter.
    console.warn(`Could not end encounter message ${messageId}:`, err);
  }
}

/**
 * Tells whether an encounter message is outdated because the channel has a
 * newer encounter. Encounters from before the bot stored messages count as
 * current.
 */
export async function isOldEncounterCard(
  message: { id: string },
  guildId: string,
  channelId: string,
  db: Pick<Database, "getEncounterMessage">,
): Promise<boolean> {
  const current = await db.getEncounterMessage(guildId, channelId);
  return current !== null && current !== message.id;
}

/**
 * Replaces the encounter of a channel with a new one and posts its card.
 *
 * @param interaction The interaction whose channel gets the encounter.
 * @param db The database used to store encounter names and artwork.
 * @param lang The localized strings of the guild.
 * @param post Sends the card, for example as a reply or a follow-up.
 * @throws {PokemonUnavailableError} When no Pokemon could be loaded. The
 * current encounter is kept in that case.
 */
export async function startEncounter(
  interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
  db: Database,
  lang: Lang,
  post: (message: ReturnType<typeof encounterMessage>) => Promise<Message>,
) {
  const guildId = interaction.guildId!;
  const channelId = interaction.channelId!;
  const pokemon = await loadPokemon();
  await db.clearEncounters(guildId, channelId);
  await db.unsetArtwork(guildId, channelId);
  await endEncounterCard(interaction, db, lang);
  // The numeric PokeAPI id is an accepted guess, like every localized name.
  await db.addEncounter(guildId, channelId, pokemon.id, "id");
  for (const { name, languageName } of pokemon.names) {
    console.log(
      `Guild: ${guildId}, Channel: ${channelId}, Name: ${name}, Language: ${languageName}`,
    );
    await db.addEncounter(guildId, channelId, name, languageName);
  }
  await db.setArtwork(guildId, channelId, pokemon.artworkUrl);
  const message = await post(encounterMessage(lang, pokemon.spriteUrl));
  await db.setEncounterMessage(guildId, channelId, message.id);
  await db.setLastExplore(guildId, channelId, Date.now());
}

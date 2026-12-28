/**
 * Implements `/explore`, which starts a new Pokemon encounter and posts the
 * catch button for players in the current channel.
 */
import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import Database from "./data/postgres.ts";
import { CardColor } from "./card.ts";
import { PokemonUnavailableError, startEncounter } from "./encounter.ts";
import Language from "./language.ts";
import Util from "./util.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

export default class Explore {
  /**
   * Starts a new encounter when the user is a configured moderator.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to store encounter names and artwork.
   * @returns A promise that resolves after the encounter reply is sent or denied.
   */
  static async explore(interaction: ChatInputCommandInteraction, db: Database) {
    const lang = await Language.getLanguage(interaction.guildId!, db);
    if (await Util.deferForModerator(interaction, db, lang, "explore")) {
      await Explore.start(interaction, db, lang);
    }
  }

  /**
   * Answers a deferred command with a new encounter, or with an error message
   * when no Pokemon could be loaded.
   *
   * @returns True when the encounter was started.
   */
  static async start(
    interaction: ChatInputCommandInteraction,
    db: Database,
    lang: { code: string; obj: { [key: string]: string } },
  ): Promise<boolean> {
    try {
      await startEncounter(
        interaction,
        db,
        lang,
        (message) => interaction.editReply(message),
      );
      return true;
    } catch (err) {
      if (!(err instanceof PokemonUnavailableError)) throw err;
      await Util.editReply(
        interaction,
        lang.obj["pokemon_unavailable_title"],
        lang.obj["pokemon_unavailable_description"],
        lang,
        CardColor.Error,
      );
      return false;
    }
  }

  /**
   * Builds the Discord slash-command definition for `/explore`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.explore_name)
      .setNameLocalizations({
        de: deLocalizations.explore_name,
      })
      .setDescription(enLocalizations.explore_description)
      .setDescriptionLocalizations({
        de: deLocalizations.explore_description,
      });
  }
}

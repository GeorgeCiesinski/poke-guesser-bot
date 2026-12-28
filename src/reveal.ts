/**
 * Implements `/reveal`, allowing moderators to end the current encounter and
 * show the correct Pokemon names.
 */
import {
  ChatInputCommandInteraction,
  GuildMember,
  SlashCommandBuilder,
} from "discord.js";
import Database from "./data/postgres.ts";
import Lightning from "./lightning.ts";
import Language from "./language.ts";
import { CardColor } from "./card.ts";
import Util from "./util.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

export default class Reveal {
  /**
   * Reveals the active encounter's answer when invoked by a configured moderator.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to read and clear the active encounter.
   * @returns A promise that resolves after the reveal reply is edited.
   */
  static async reveal(interaction: ChatInputCommandInteraction, db: Database) {
    await interaction.deferReply(); // PokeBot is thinking
    const lang = await Language.getLanguage(interaction.guildId!, db);
    const isMod = await Util.isModerator(
      interaction.member as GuildMember | null,
      db,
    );
    if (!isMod) {
      await Util.editReply(
        interaction,
        lang.obj["reveal_no_mod_title"],
        lang.obj["reveal_no_mod_description"],
        lang,
        CardColor.Error,
      );
      return;
    }
    const encounter = await db.getEncounter(
      interaction.guildId!,
      interaction.channelId,
    );
    if (encounter.length > 0) {
      // The encounter also contains the Pokemon's id as an accepted guess.
      const names = encounter
        .filter((row) => row.getDataValue("language") !== "id")
        .map((row) => ({
          name: Util.capitalize(row.getDataValue("name")),
          language: row.getDataValue("language"),
        }));
      const englishName = names.find(({ language }) =>
        language === "en"
      )?.name ??
        names[0]?.name ?? lang.obj["not_available"];
      // Several languages can share a name, so list each one only once.
      const otherNames = [...new Set(names.map(({ name }) => name))]
        .filter((name) => name !== englishName);
      console.log(
        `Mod requested reveal: ${englishName} (${otherNames.join(", ")})`,
      );
      await Util.editReply(
        interaction,
        lang.obj["reveal_pokemon_escaped_title"],
        lang.obj["reveal_pokemon_escaped_description"]
          .replace("<englishPokemon>", englishName)
          .replace(
            " (<inBrackets>)",
            otherNames.length > 0 ? ` (${otherNames.join(", ")})` : "",
          ),
        lang,
      );
      await db.clearEncounters(interaction.guildId!, interaction.channelId);
      await Lightning.checkLightning(interaction, db);
    } else {
      await Util.editReply(
        interaction,
        lang.obj["reveal_no_encounter_title"],
        lang.obj["reveal_no_encounter_description"],
        lang,
        CardColor.Error,
      );
    }
  }

  /**
   * Builds the Discord slash-command definition for `/reveal`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.reveal_name)
      .setNameLocalizations({
        de: deLocalizations.reveal_name,
      })
      .setDescription(enLocalizations.reveal_description)
      .setDescriptionLocalizations({
        de: deLocalizations.reveal_description,
      });
  }
}

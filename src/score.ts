/**
 * Implements the `/score` command for showing a user's current guild score.
 */
import {
  ChatInputCommandInteraction,
  escapeMarkdown,
  SlashCommandBuilder,
} from "discord.js";
import { cardMessage, createCard, text } from "./card.ts";
import Database from "./data/postgres.ts";
import Language from "./language.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

export default class Score {
  /**
   * Replies with the selected user's position and score in the current guild.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to fetch the user's score.
   * @returns A promise that resolves after the score reply is edited.
   */
  static async score(interaction: ChatInputCommandInteraction, db: Database) {
    await interaction.deferReply(); // PokeBot is thinking
    const lang = await Language.getLanguage(interaction.guildId!, db);
    // "show" is the only subcommand.
    const user = interaction.options.getUser("user", false) ??
      interaction.user;
    const userScore = await db.getScore(interaction.guild!.id, user.id);
    const notAvailable = lang.obj["not_available"];
    const position = userScore ? `#${userScore.position}` : notAvailable;
    const score = userScore ? userScore.score : notAvailable;
    await interaction.editReply(cardMessage(createCard(lang, {
      title: lang.obj["score"],
      extend: (container) =>
        container.addSectionComponents((section) =>
          section
            .addTextDisplayComponents(
              text(
                `### ${escapeMarkdown(user.tag)}\n<@${user.id}>\n` +
                  `🏅 **${lang.obj["position"]}:** ${position}\n` +
                  `🎯 **${lang.obj["score"]}:** ${score}`,
              ),
            )
            .setThumbnailAccessory((thumbnail) =>
              thumbnail.setURL(user.displayAvatarURL())
            )
        ),
    })));
  }

  /**
   * Builds the Discord slash-command definition for `/score`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.score_name)
      .setNameLocalizations({
        de: deLocalizations.score_name,
      })
      .setDescription(enLocalizations.score_description)
      .setDescriptionLocalizations({
        de: deLocalizations.score_description,
      })
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.score_show_name)
          .setNameLocalizations({
            de: deLocalizations.score_show_name,
          })
          .setDescription(enLocalizations.score_show_description)
          .setDescriptionLocalizations({
            de: deLocalizations.score_show_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.score_show_user_name)
              .setNameLocalizations({
                de: deLocalizations.score_show_user_name,
              })
              .setDescription(enLocalizations.score_show_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.score_show_user_description,
              })
          )
      );
  }
}

/**
 * Implements the `/mod delay` subcommand group. A delayed player has to wait
 * after every new encounter before their guesses count, so that others can
 * guess first.
 */
import {
  ChatInputCommandInteraction,
  SlashCommandSubcommandGroupBuilder,
} from "discord.js";
import Database from "./data/postgres.ts";
import Language from "./language.ts";
import { CardColor } from "./card.ts";
import { describeDelay, readDuration } from "./restriction.ts";
import Util from "./util.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

export default class Delay {
  /**
   * Handles `/mod delay` subcommands and reports placeholder results.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database holding the delays and the guild language.
   * @returns A promise that resolves after the delay reply is edited.
   */
  static async delay(interaction: ChatInputCommandInteraction, db: Database) {
    const lang = await Language.getLanguage(interaction.guild!.id, db);
    const subcommand = interaction.options.getSubcommand();
    const guildId = interaction.guildId!;
    const user = interaction.options.getUser("user", true);
    const notSet = lang.obj["mod_delay_not_set"].replace(
      "{user}",
      `<@${user.id}>`,
    );
    switch (subcommand) {
      case "set": {
        try {
          const seconds = readDuration(interaction);
          if (seconds === null) throw lang.obj["mod_invalid_duration"];
          await db.setDelay(guildId, user.id, seconds);
          await Util.editReply(
            interaction,
            lang.obj["mod_delay_set_title_success"],
            describeDelay(
              lang.obj["mod_delay_show_description_success"],
              user.id,
              seconds,
            ),
            lang,
            CardColor.Success,
          );
        } catch (err) {
          await Util.editReply(
            interaction,
            lang.obj["mod_delay_set_title_failed"],
            `${lang.obj["mod_delay_set_description_failed"]}${err}`,
            lang,
            CardColor.Error,
          );
        }
        break;
      }
      case "unset": {
        try {
          const removed = await db.unsetDelay(guildId, user.id);
          await Util.editReply(
            interaction,
            removed
              ? lang.obj["mod_delay_unset_title_success"]
              : lang.obj["mod_delay_unset_title_failed"],
            removed ? lang.obj["mod_delay_unset_description_success"] : notSet,
            lang,
            removed ? CardColor.Success : CardColor.Error,
          );
        } catch (err) {
          await Util.editReply(
            interaction,
            lang.obj["mod_delay_unset_title_failed"],
            `${lang.obj["mod_delay_unset_description_failed"]}${err}`,
            lang,
            CardColor.Error,
          );
        }
        break;
      }
      case "show": {
        try {
          const seconds = await db.getDelay(guildId, user.id);
          await Util.editReply(
            interaction,
            lang.obj["mod_delay_show_title_success"],
            seconds === null ? notSet : describeDelay(
              lang.obj["mod_delay_show_description_success"],
              user.id,
              seconds,
            ),
            lang,
          );
        } catch (err) {
          await Util.editReply(
            interaction,
            lang.obj["mod_delay_show_title_failed"],
            `${lang.obj["mod_delay_show_description_failed"]}${err}`,
            lang,
            CardColor.Error,
          );
        }
        break;
      }
      default: {
        await Util.editReply(
          interaction,
          lang.obj["error_invalid_subcommand_title"],
          lang.obj["error_invalid_subcommand_description"]
            .replace("<commandName>", interaction.commandName)
            .replace("<subcommandName>", subcommand),
          lang,
          CardColor.Error,
        );
      }
    }
  }

  /**
   * Builds the Discord slash-command subcommand group for `/mod delay`.
   *
   * @param subcommandgroup The builder supplied by the parent `/mod` command.
   * @returns The same builder populated with localized delay subcommands.
   */
  static getRegisterObject(
    subcommandgroup: SlashCommandSubcommandGroupBuilder,
  ): SlashCommandSubcommandGroupBuilder {
    return subcommandgroup
      .setName(enLocalizations.delay_name)
      .setNameLocalizations({
        de: deLocalizations.delay_name,
      })
      .setDescription(enLocalizations.delay_description)
      .setDescriptionLocalizations({
        de: deLocalizations.delay_description,
      })
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.delay_set_name)
          .setNameLocalizations({
            de: deLocalizations.delay_set_name,
          })
          .setDescription(enLocalizations.delay_set_description)
          .setDescriptionLocalizations({
            de: deLocalizations.delay_set_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.delay_set_user_name)
              .setNameLocalizations({
                de: deLocalizations.delay_set_user_name,
              })
              .setDescription(enLocalizations.delay_set_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.delay_set_user_description,
              })
              .setRequired(true)
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.delay_set_days_name)
              .setNameLocalizations({
                de: deLocalizations.delay_set_days_name,
              })
              .setDescription(enLocalizations.delay_set_days_description)
              .setDescriptionLocalizations({
                de: deLocalizations.delay_set_days_description,
              })
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.delay_set_hours_name)
              .setNameLocalizations({
                de: deLocalizations.delay_set_hours_name,
              })
              .setDescription(enLocalizations.delay_set_hours_description)
              .setDescriptionLocalizations({
                de: deLocalizations.delay_set_hours_description,
              })
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.delay_set_minutes_name)
              .setNameLocalizations({
                de: deLocalizations.delay_set_minutes_name,
              })
              .setDescription(enLocalizations.delay_set_minutes_description)
              .setDescriptionLocalizations({
                de: deLocalizations.delay_set_minutes_description,
              })
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.delay_set_seconds_name)
              .setNameLocalizations({
                de: deLocalizations.delay_set_seconds_name,
              })
              .setDescription(enLocalizations.delay_set_seconds_description)
              .setDescriptionLocalizations({
                de: deLocalizations.delay_set_seconds_description,
              })
          )
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.delay_unset_name)
          .setNameLocalizations({
            de: deLocalizations.delay_unset_name,
          })
          .setDescription(enLocalizations.delay_unset_description)
          .setDescriptionLocalizations({
            de: deLocalizations.delay_unset_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.delay_unset_user_name)
              .setNameLocalizations({
                de: deLocalizations.delay_unset_user_name,
              })
              .setDescription(enLocalizations.delay_unset_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.delay_unset_user_description,
              })
              .setRequired(true)
          )
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.delay_show_name)
          .setNameLocalizations({
            de: deLocalizations.delay_show_name,
          })
          .setDescription(enLocalizations.delay_show_description)
          .setDescriptionLocalizations({
            de: deLocalizations.delay_show_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.delay_show_user_name)
              .setNameLocalizations({
                de: deLocalizations.delay_show_user_name,
              })
              .setDescription(enLocalizations.delay_show_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.delay_show_user_description,
              })
              .setRequired(true)
          )
      );
  }
}

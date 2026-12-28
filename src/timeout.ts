/**
 * Implements the `/mod timeout` subcommand group. A player in timeout cannot
 * catch Pokemon until the timeout ends. Discord's own timeouts have the same
 * effect, but can only be changed in Discord.
 */
import {
  ChatInputCommandInteraction,
  SlashCommandSubcommandGroupBuilder,
} from "discord.js";
import Database from "./data/postgres.ts";
import Language from "./language.ts";
import { CardColor } from "./card.ts";
import {
  describeTimeout,
  discordTimeoutEnd,
  readDuration,
} from "./restriction.ts";
import Util from "./util.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

export default class Timeout {
  /**
   * Handles `/mod timeout` subcommands and reports placeholder results.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database holding the timeouts and the guild language.
   * @returns A promise that resolves after the timeout reply is edited.
   */
  static async timeout(
    interaction: ChatInputCommandInteraction,
    db: Database,
  ): Promise<void> {
    const lang = await Language.getLanguage(interaction.guildId!, db);
    const subcommand = interaction.options.getSubcommand();
    const guildId = interaction.guildId!;
    const user = interaction.options.getUser("user", true);
    const notSet = lang.obj["mod_timeout_not_set"].replace(
      "{user}",
      `<@${user.id}>`,
    );
    switch (subcommand) {
      case "set": {
        try {
          const seconds = readDuration(interaction);
          if (seconds === null) throw lang.obj["mod_invalid_duration"];
          const until = Date.now() + seconds * 1000;
          await db.setTimeout(guildId, user.id, until);
          await Util.editReply(
            interaction,
            lang.obj["mod_timeout_set_title_success"],
            describeTimeout(
              lang.obj["mod_timeout_show_description_success"],
              user.id,
              until,
            ),
            lang,
            CardColor.Success,
          );
        } catch (err) {
          await Util.editReply(
            interaction,
            lang.obj["mod_timeout_set_title_failed"],
            `${lang.obj["mod_timeout_set_description_failed"]}${err}`,
            lang,
            CardColor.Error,
          );
        }
        break;
      }
      case "unset": {
        try {
          const removed = await db.unsetTimeout(guildId, user.id);
          await Util.editReply(
            interaction,
            removed
              ? lang.obj["mod_timeout_unset_title_success"]
              : lang.obj["mod_timeout_unset_title_failed"],
            removed
              ? lang.obj["mod_timeout_unset_description_success"]
              : notSet,
            lang,
            removed ? CardColor.Success : CardColor.Error,
          );
        } catch (err) {
          await Util.editReply(
            interaction,
            lang.obj["mod_timeout_unset_title_failed"],
            `${lang.obj["mod_timeout_unset_description_failed"]}${err}`,
            lang,
            CardColor.Error,
          );
        }
        break;
      }
      case "show": {
        try {
          const until = await db.getTimeout(guildId, user.id);
          const discordUntil = discordTimeoutEnd(
            interaction.options.getMember("user"),
          );
          const lines = [];
          // "No timeout" would be misleading next to a Discord timeout.
          if (until !== null || discordUntil === null) {
            lines.push(
              until === null ? notSet : describeTimeout(
                lang.obj["mod_timeout_show_description_success"],
                user.id,
                until,
              ),
            );
          }
          if (discordUntil !== null) {
            lines.push(describeTimeout(
              lang.obj["mod_timeout_show_discord"],
              user.id,
              discordUntil,
            ));
          }
          await Util.editReply(
            interaction,
            lang.obj["mod_timeout_show_title_success"],
            lines.join("\n"),
            lang,
          );
        } catch (err) {
          await Util.editReply(
            interaction,
            lang.obj["mod_timeout_show_title_failed"],
            `${lang.obj["mod_timeout_show_description_failed"]}${err}`,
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
        break;
      }
    }
  }

  /**
   * Builds the Discord slash-command subcommand group for `/mod timeout`.
   *
   * @param subcommandgroup The builder supplied by the parent `/mod` command.
   * @returns The same builder populated with localized timeout subcommands.
   */
  static getRegisterObject(
    subcommandgroup: SlashCommandSubcommandGroupBuilder,
  ): SlashCommandSubcommandGroupBuilder {
    return subcommandgroup
      .setName(enLocalizations.timeout_name)
      .setNameLocalizations({
        de: deLocalizations.timeout_name,
      })
      .setDescription(enLocalizations.timeout_description)
      .setDescriptionLocalizations({
        de: deLocalizations.timeout_description,
      })
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.timeout_set_name)
          .setNameLocalizations({
            de: deLocalizations.timeout_set_name,
          })
          .setDescription(enLocalizations.timeout_set_description)
          .setDescriptionLocalizations({
            de: deLocalizations.timeout_set_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.timeout_set_user_name)
              .setNameLocalizations({
                de: deLocalizations.timeout_set_user_name,
              })
              .setDescription(enLocalizations.timeout_set_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.timeout_set_user_description,
              })
              .setRequired(true)
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.timeout_set_days_name)
              .setNameLocalizations({
                de: deLocalizations.timeout_set_days_name,
              })
              .setDescription(enLocalizations.timeout_set_days_description)
              .setDescriptionLocalizations({
                de: deLocalizations.timeout_set_days_description,
              })
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.timeout_set_hours_name)
              .setNameLocalizations({
                de: deLocalizations.timeout_set_hours_name,
              })
              .setDescription(enLocalizations.timeout_set_hours_description)
              .setDescriptionLocalizations({
                de: deLocalizations.timeout_set_hours_description,
              })
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.timeout_set_minutes_name)
              .setNameLocalizations({
                de: deLocalizations.timeout_set_minutes_name,
              })
              .setDescription(enLocalizations.timeout_set_minutes_description)
              .setDescriptionLocalizations({
                de: deLocalizations.timeout_set_minutes_description,
              })
          )
          .addIntegerOption((option) =>
            option
              .setMinValue(0)
              .setName(enLocalizations.timeout_set_seconds_name)
              .setNameLocalizations({
                de: deLocalizations.timeout_set_seconds_name,
              })
              .setDescription(enLocalizations.timeout_set_seconds_description)
              .setDescriptionLocalizations({
                de: deLocalizations.timeout_set_seconds_description,
              })
          )
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.timeout_unset_name)
          .setNameLocalizations({
            de: deLocalizations.timeout_unset_name,
          })
          .setDescription(enLocalizations.timeout_unset_description)
          .setDescriptionLocalizations({
            de: deLocalizations.timeout_unset_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.timeout_unset_user_name)
              .setNameLocalizations({
                de: deLocalizations.timeout_unset_user_name,
              })
              .setDescription(enLocalizations.timeout_unset_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.timeout_unset_user_description,
              })
              .setRequired(true)
          )
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.timeout_show_name)
          .setNameLocalizations({
            de: deLocalizations.timeout_show_name,
          })
          .setDescription(enLocalizations.timeout_show_description)
          .setDescriptionLocalizations({
            de: deLocalizations.timeout_show_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.timeout_show_user_name)
              .setNameLocalizations({
                de: deLocalizations.timeout_show_user_name,
              })
              .setDescription(enLocalizations.timeout_show_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.timeout_show_user_description,
              })
              .setRequired(true)
          )
      );
  }
}

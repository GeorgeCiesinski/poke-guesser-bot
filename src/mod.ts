/**
 * Implements `/mod`, including moderator-only score actions and delegation to
 * delay, timeout, and championship subcommand groups.
 */
import {
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import Language from "./language.ts";
import { CardColor } from "./card.ts";
import Util from "./util.ts";
import Delay from "./delay.ts";
import Timeout from "./timeout.ts";
import Championship from "./championship.ts";
import Database from "./data/postgres.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

/**
 * Rejects amounts below a minimum. The option's own minimum is 0, but adding or
 * removing 0 points makes no sense.
 */
function requireAmount(
  amount: number,
  min: number,
  lang: { obj: { [key: string]: string } },
) {
  if (amount < min) {
    throw lang.obj["mod_score_amount_too_low"].replace("{min}", String(min));
  }
}

export default class Mod {
  /**
   * Routes moderator subcommands after verifying the invoker has mod access.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to verify mods and update score state.
   * @returns A promise that resolves after the moderator reply is edited.
   */
  static async mod(interaction: ChatInputCommandInteraction, db: Database) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // PokeBot is thinking
    const lang = await Language.getLanguage(interaction.guildId!, db);
    const isMod = await Util.isModerator(
      interaction.member as GuildMember | null,
      db,
    );
    if (isMod) {
      const subcommandgroup = interaction.options.getSubcommandGroup();
      const subcommand = interaction.options.getSubcommand();
      switch (subcommandgroup) {
        case "score": // /mod score ?
          // Score is registered as a top-level subcommand, so it is handled in
          // the default group branch below.
          break;
        case "delay": // /mod delay ?
          await Delay.delay(interaction, db);
          break;
        case "timeout": // /mod timeout ?
          await Timeout.timeout(interaction, db);
          break;
        case "championship": // /mod championship ?
          await Championship.championship(interaction, db);
          break;
        default:
          switch (subcommand) {
            case "score": {
              const user = interaction.options.getUser("user", false) ||
                interaction.user;
              const action = interaction.options.getString("action", false);
              const amount = interaction.options.getInteger("amount", true);
              // The score action is user-selected because Discord slash commands
              // cannot express dynamic verbs inside one subcommand name.
              switch (action) {
                case "add": {
                  try {
                    requireAmount(amount, 1, lang);
                    await db.addScore(interaction.guild!.id, user.id, amount);
                    await Util.editReply(
                      interaction,
                      lang.obj["mod_score_add_title_success"],
                      lang.obj["mod_score_add_description_success"],
                      lang,
                      CardColor.Success,
                    );
                  } catch (err) {
                    await Util.editReply(
                      interaction,
                      lang.obj["mod_score_add_title_failed"],
                      `${lang.obj["mod_score_add_description_failed"]}${err}`,
                      lang,
                      CardColor.Error,
                    );
                  }
                  break;
                }
                case "remove": {
                  try {
                    requireAmount(amount, 1, lang);
                    await db.removeScore(
                      interaction.guild!.id,
                      user.id,
                      amount,
                    );
                    await Util.editReply(
                      interaction,
                      lang.obj["mod_score_remove_title_success"],
                      lang.obj["mod_score_remove_description_success"],
                      lang,
                      CardColor.Success,
                    );
                  } catch (err) {
                    await Util.editReply(
                      interaction,
                      lang.obj["mod_score_remove_title_failed"],
                      `${
                        lang.obj["mod_score_remove_description_failed"]
                      }${err}`,
                      lang,
                      CardColor.Error,
                    );
                  }
                  break;
                }
                case "set": {
                  try {
                    requireAmount(amount, 0, lang);
                    await db.setScore(interaction.guild!.id, user.id, amount);
                    await Util.editReply(
                      interaction,
                      lang.obj["mod_score_set_title_success"],
                      lang.obj["mod_score_set_description_success"],
                      lang,
                      CardColor.Success,
                    );
                  } catch (err) {
                    await Util.editReply(
                      interaction,
                      lang.obj["mod_score_set_title_failed"],
                      `${lang.obj["mod_score_set_description_failed"]}${err}`,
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
                      .replace("<subcommandName>", action!),
                    lang,
                    CardColor.Error,
                  );
                }
              }
              break;
            }
            default:
              await Util.editReply(
                interaction,
                lang.obj["error_invalid_subcommand_title"],
                lang.obj["error_invalid_subcommand_description"]
                  .replace("<commandName>", interaction.commandName)
                  .replace(
                    "<subcommandName>",
                    subcommandgroup + " " + subcommand,
                  ),
                lang,
                CardColor.Error,
              );
              break;
          }
          break;
      }
    } else {
      await Util.editReply(
        interaction,
        lang.obj["mod_no_mod_title"],
        lang.obj["mod_no_mod_description"],
        lang,
        CardColor.Error,
      );
    }
  }

  /**
   * Builds the Discord slash-command definition for `/mod`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.mod_name)
      .setNameLocalizations({
        de: deLocalizations.mod_name,
      })
      .setDescription(enLocalizations.mod_description)
      .setDescriptionLocalizations({
        de: deLocalizations.mod_description,
      })
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.mod_score_name)
          .setNameLocalizations({
            de: deLocalizations.mod_score_name,
          })
          .setDescription(enLocalizations.mod_score_description)
          .setDescriptionLocalizations({
            de: deLocalizations.mod_score_description,
          })
          .addUserOption((option) =>
            option
              .setName(enLocalizations.mod_score_user_name)
              .setNameLocalizations({ de: deLocalizations.mod_score_user_name })
              .setDescription(enLocalizations.mod_score_user_description)
              .setDescriptionLocalizations({
                de: deLocalizations.mod_score_user_description,
              })
              .setRequired(true)
          )
          .addStringOption((option) =>
            option
              .setName(enLocalizations.mod_score_action_name)
              .setNameLocalizations({
                de: deLocalizations.mod_score_action_name,
              })
              .setDescription(enLocalizations.mod_score_action_description)
              .setDescriptionLocalizations({
                de: deLocalizations.mod_score_action_description,
              })
              .setChoices(
                {
                  name: enLocalizations.mod_score_action_choice_add,
                  name_localizations: {
                    de: deLocalizations.mod_score_action_choice_add,
                  },
                  value: "add",
                },
                {
                  name: enLocalizations.mod_score_action_choice_remove,
                  name_localizations: {
                    de: deLocalizations.mod_score_action_choice_remove,
                  },
                  value: "remove",
                },
                {
                  name: enLocalizations.mod_score_action_choice_set,
                  name_localizations: {
                    de: deLocalizations.mod_score_action_choice_set,
                  },
                  value: "set",
                },
              )
              .setRequired(true)
          )
          .addIntegerOption((option) =>
            option
              .setName(enLocalizations.mod_score_amount_name)
              .setNameLocalizations({
                de: deLocalizations.mod_score_amount_name,
              })
              .setDescription(enLocalizations.mod_score_amount_description)
              .setDescriptionLocalizations({
                de: deLocalizations.mod_score_amount_description,
              })
              .setMinValue(0)
              .setRequired(true)
          )
      )
      .addSubcommandGroup((subcommandgroup) =>
        Delay.getRegisterObject(subcommandgroup)
      )
      .addSubcommandGroup((subcommandgroup) =>
        Timeout.getRegisterObject(subcommandgroup)
      )
      .addSubcommandGroup((subcommandgroup) =>
        Championship.getRegisterObject(subcommandgroup)
      );
  }
}

/**
 * Implements the `/help` command and its localized slash-command registration.
 */
import {
  ChatInputCommandInteraction,
  MessageFlags,
  SeparatorBuilder,
  SlashCommandBuilder,
} from "discord.js";
import { CardColor, cardMessage, createCard, text } from "./card.ts";
import Util from "./util.ts";
import Language from "./language.ts";
import Database from "./data/postgres.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

export type HelpTopic = {
  /** Language key of the heading. */
  title: string;
  /** Related commands, as pairs of usage and the description's language key. */
  groups: { emoji: string; commands: [usage: string, description: string][] }[];
};

/** The help cards by the value of the command's `type` option. */
const HELP_TOPICS: Record<string, HelpTopic | undefined> = {
  admin: {
    title: "help_admin_title",
    groups: [
      {
        emoji: "🛡️",
        commands: [
          ["/settings mods add <role or user>", "help_settings_mods_add"],
          ["/settings mods remove <role or user>", "help_settings_mods_remove"],
          ["/settings mods show", "help_settings_mods_show"],
          ["/settings mods help", "help_settings_mods_help"],
        ],
      },
      {
        emoji: "💬",
        commands: [
          ["/settings channels add <channel>", "help_settings_channels_add"],
          [
            "/settings channels remove <channel>",
            "help_settings_channels_remove",
          ],
          ["/settings channels show", "help_settings_channels_show"],
          ["/settings channels help", "help_settings_channels_help"],
        ],
      },
      {
        emoji: "⚙️",
        commands: [
          ["/settings show", "help_settings_show"],
          ["/settings reset", "help_settings_reset"],
          ["/settings help", "help_settings_help"],
        ],
      },
    ],
  },
  mod: {
    title: "help_mod_title",
    groups: [
      {
        emoji: "🌿",
        commands: [
          ["/explore", "help_explore"],
          ["/reveal", "help_reveal"],
        ],
      },
      {
        emoji: "🎯",
        commands: [
          ["/mod score add <user> [<score>]", "help_mod_score_add"],
          ["/mod score remove <user> [<score>]", "help_mod_score_remove"],
          ["/mod score set <user> [<score>]", "help_mod_score_set"],
        ],
      },
      {
        emoji: "⏳",
        commands: [
          ["/mod delay set <user> <delay>", "help_mod_delay_set"],
          ["/mod delay unset <user>", "help_mod_delay_unset"],
          ["/mod delay show <user>", "help_mod_delay_show"],
          ["/mod timeout set <user> <timeout>", "help_mod_timeout_set"],
          ["/mod timeout unset <user>", "help_mod_timeout_unset"],
          ["/mod timeout show <user>", "help_mod_timeout_show"],
        ],
      },
      {
        emoji: "🏆",
        commands: [
          ["/mod championship new", "help_mod_championship_new"],
          ["/settings mods help", "help_settings_mods_help"],
        ],
      },
    ],
  },
  player: {
    title: "help_player_title",
    groups: [
      {
        emoji: "🎮",
        commands: [
          ["/catch <pokemon>", "help_catch"],
          ["/leaderboard", "help_leaderboard"],
          ["/score show [<user>]", "help_score_show"],
        ],
      },
      {
        emoji: "🔒",
        commands: [
          ["/my-data download", "help_my_data_download"],
          ["/my-data delete", "help_my_data_delete"],
        ],
      },
    ],
  },
};

/**
 * Builds a help card with a section for each group of commands.
 *
 * @param lang The localized strings of the guild.
 * @param topic The commands to list.
 */
export function helpMessage(
  lang: { obj: { [key: string]: string } },
  topic: HelpTopic,
) {
  return cardMessage(createCard(lang, {
    title: lang.obj[topic.title],
    extend: (container) => {
      for (const { emoji, commands } of topic.groups) {
        const lines = commands.map(([usage, description]) =>
          `${emoji} \`${usage}\`\n-# ${lang.obj[description]}`
        );
        container
          .addSeparatorComponents(new SeparatorBuilder())
          .addTextDisplayComponents(text(lines.join("\n")));
      }
    },
  }));
}

export default class Help {
  /**
   * Replies with role-specific help text for admins, moderators, or players.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to resolve the guild language.
   * @returns A promise that resolves after the interaction reply is edited.
   */
  static async help(interaction: ChatInputCommandInteraction, db: Database) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // PokeBot is thinking
    const lang = await Language.getLanguage(interaction.guild!.id, db);
    const type = interaction.options.getString("type");
    const topic = type ? HELP_TOPICS[type] : undefined;
    if (!topic) {
      await Util.editReply(
        interaction,
        lang.obj["error_invalid_subcommand_title"],
        lang.obj["error_invalid_subcommand_description"]
          .replace("<commandName>", interaction.commandName)
          .replace("<subcommandName>", type ? type : "null"),
        lang,
        CardColor.Error,
      );
      return;
    }
    await interaction.editReply(helpMessage(lang, topic));
  }

  /**
   * Builds the Discord slash-command definition for `/help`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.help_name)
      .setNameLocalizations({
        de: deLocalizations.help_name,
      })
      .setDescription(enLocalizations.help_description)
      .setDescriptionLocalizations({
        de: deLocalizations.help_description,
      })
      .addStringOption((option) =>
        option
          .setName(enLocalizations.help_type_name)
          .setNameLocalizations({
            de: deLocalizations.help_type_name,
          })
          .setDescription(enLocalizations.help_type_description)
          .setDescriptionLocalizations({
            de: deLocalizations.help_type_description,
          })
          .setRequired(true)
          .setChoices(
            {
              name: enLocalizations.help_type_admin_name,
              name_localizations: {
                de: deLocalizations.help_type_admin_name,
              },
              value: "admin",
            },
            {
              name: enLocalizations.help_type_mod_name,
              name_localizations: {
                de: deLocalizations.help_type_mod_name,
              },
              value: "mod",
            },
            {
              name: enLocalizations.help_type_player_name,
              name_localizations: {
                de: deLocalizations.help_type_player_name,
              },
              value: "player",
            },
          )
      );
  }
}

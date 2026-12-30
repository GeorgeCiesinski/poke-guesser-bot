/**
 * Implements `/settings`, including moderator, channel, language, username,
 * leaderboard, and reset subcommands plus the localized command registration tree.
 */
import {
  ChatInputCommandInteraction,
  GuildChannel,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  PermissionsBitField,
  Role,
  SeparatorBuilder,
  SlashCommandBuilder,
} from "discord.js";
import type { Model } from "sequelize";
import Database, { LEADERBOARD_STYLES } from "./data/postgres.ts";
import Language, { LANGUAGES } from "./language.ts";
import { CardColor, cardMessage, createCard, text } from "./card.ts";
import { helpMessage, type HelpTopic } from "./help.ts";
import Util from "./util.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

/** The help cards of the `/settings` subcommand groups. */
export const SETTINGS_HELP_TOPICS: Record<string, HelpTopic | undefined> = {
  mods: {
    title: "settings_mods_help",
    groups: [{
      emoji: "🛡️",
      commands: [
        ["/settings mods add <role or user>", "settings_mods_add"],
        [
          "/settings mods remove <role or user>",
          "settings_mods_remove",
        ],
        ["/settings mods show", "settings_mods_show"],
      ],
    }],
  },
  channels: {
    title: "settings_channels_help",
    groups: [{
      emoji: "💬",
      commands: [
        ["/settings channels add <channel>", "settings_channels_add"],
        ["/settings channels remove <channel>", "settings_channels_remove"],
        ["/settings channels show", "settings_channels_show"],
      ],
    }],
  },
  language: {
    title: "settings_language_help",
    groups: [{
      emoji: "🌐",
      commands: [
        ["/settings language set <language code>", "settings_language_set"],
        ["/settings language unset", "settings_language_unset"],
        ["/settings language show", "settings_language_show"],
      ],
    }],
  },
  username: {
    title: "settings_username_help",
    groups: [{
      emoji: "👤",
      commands: [
        ["/settings username set <mode>", "settings_username_set"],
        [
          "/settings username unset",
          "settings_username_unset",
        ],
        ["/settings username show", "settings_username_show"],
      ],
    }],
  },
  leaderboard: {
    title: "settings_leaderboard_help",
    groups: [{
      emoji: "🏆",
      commands: [
        ["/settings leaderboard set <style>", "settings_leaderboard_set"],
        ["/settings leaderboard unset", "settings_leaderboard_unset"],
        ["/settings leaderboard show", "settings_leaderboard_show"],
      ],
    }],
  },
};

/** The card of `/settings help`: every group plus the general commands. */
export const ALL_SETTINGS_HELP: HelpTopic = {
  title: "settings_help",
  groups: [
    ...Object.values(SETTINGS_HELP_TOPICS).flatMap((topic) =>
      topic?.groups ?? []
    ),
    {
      emoji: "⚙️",
      commands: [
        ["/settings reset", "settings_reset"],
        [
          "/settings show",
          "settings_show",
        ],
      ],
    },
  ],
};

/**
 * Maximum length of the mod and the channel list in `/settings show`. Discord
 * allows 4000 characters for the whole message.
 */
const MAX_LIST_LENGTH = 1500;

/**
 * Joins mentions up to {@link MAX_LIST_LENGTH}. If some don't fit, their number
 * and the command that lists them are added.
 */
function joinWithinLimit(mentions: string[], command: string): string {
  let list = "";
  for (const [i, mention] of mentions.entries()) {
    const next = i === 0 ? mention : `${list}, ${mention}`;
    if (next.length > MAX_LIST_LENGTH) {
      return `${list}\n-# +${mentions.length - i} · \`${command}\``;
    }
    list = next;
  }
  return list;
}

export default class Settings {
  /**
   * Handles guild settings changes and reports the result in an ephemeral reply.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to read and update guild settings.
   * @returns A promise that resolves after the settings reply is edited.
   */
  static async settings(
    interaction: ChatInputCommandInteraction,
    db: Database,
  ): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // PokeBot is thinking
    const lang = await Language.getLanguage(interaction.guildId!, db);
    // https://discord.com/developers/docs/topics/permissions#permissions-bitwise-permission-flags
    console.log(
      `Owner:${
        interaction.guild!.ownerId == interaction.user.id
      }; Administrator:${
        interaction.memberPermissions?.has(
          PermissionsBitField.Flags.Administrator,
          false,
        )
      }`,
    );
    // Server-wide settings are restricted to the owner or Discord administrators.
    if (
      interaction.guild!.ownerId != interaction.user.id /*Is Owner*/ &&
      !interaction.memberPermissions?.has(
        PermissionsBitField.Flags.Administrator,
        false,
      )
    ) {
      await Util.editReply(
        interaction,
        lang.obj["settings_command_forbidden_error_title"],
        lang.obj["settings_command_forbidden_error_description"],
        lang,
        CardColor.Error,
      );
      return;
    }
    const subcommandgroup = interaction.options.getSubcommandGroup(false);
    const subcommand = interaction.options.getSubcommand();
    switch (subcommand) {
      case "add": {
        switch (subcommandgroup) {
          case "mods": { // /settings mods add
            try {
              const mentionable = interaction.options.getMentionable(
                "mentionable",
              );
              if (mentionable) {
                await db.addMod(mentionable as GuildMember | Role);
                await Util.editReply(
                  interaction,
                  lang.obj["settings_mods_add_title_success"],
                  lang.obj["settings_mods_add_description_success"],
                  lang,
                  CardColor.Success,
                );
              }
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_mods_add_title_failed"],
                `${lang.obj["settings_mods_add_description_failed"]}${err}`,
                lang,
                CardColor.Error,
              );
            }
            break;
          }
          case "channels": { // /settings channels add
            try {
              const channel = interaction.options.getChannel("channel");
              if (channel) {
                await db.addChannel(channel as GuildChannel);
                await Util.editReply(
                  interaction,
                  lang.obj["settings_channels_add_title_success"],
                  lang.obj["settings_channels_add_description_success"],
                  lang,
                  CardColor.Success,
                );
              }
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_channels_add_title_failed"],
                `${lang.obj["settings_channels_add_description_failed"]}${err}`,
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
                .replace(
                  "<subcommandName>",
                  subcommandgroup + " " + subcommand,
                ),
              lang,
              CardColor.Error,
            );
          }
        }
        break;
      }
      case "remove": {
        switch (subcommandgroup) {
          case "mods": { // /settings mods remove
            try {
              const mentionable = interaction.options.getMentionable(
                "mentionable",
              );
              if (mentionable) {
                await db.removeMod(mentionable as GuildMember | Role);
                await Util.editReply(
                  interaction,
                  lang.obj["settings_mods_remove_title_success"],
                  lang.obj["settings_mods_remove_description_success"],
                  lang,
                  CardColor.Success,
                );
              }
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_mods_remove_title_failed"],
                `${lang.obj["settings_mods_remove_description_failed"]}${err}`,
                lang,
                CardColor.Error,
              );
            }
            break;
          }
          case "channels": { // /settings channels remove
            try {
              const channel = interaction.options.getChannel("channel");
              if (channel) {
                await db.removeChannel(channel as GuildChannel);
                await Util.editReply(
                  interaction,
                  lang.obj["settings_channels_remove_title_success"],
                  lang.obj["settings_channels_remove_description_success"],
                  lang,
                  CardColor.Success,
                );
              }
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_channels_remove_title_failed"],
                `${
                  lang.obj["settings_channels_remove_description_failed"]
                }${err}`,
                lang,
                CardColor.Error,
              );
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
        }
        break;
      }
      case "show": {
        if (!subcommandgroup) { // /settings show
          await interaction.editReply(
            await Settings.overview(interaction.guildId!, db, lang),
          );
          break;
        }
        let title = "";
        let description = "";
        switch (subcommandgroup) {
          case "mods": { // /settings mods show
            title = lang.obj["settings_mods_show_title"];
            const mods = await db.listMods(interaction.guildId!);
            for (let i = 0; i < mods.length; i++) {
              description += `${Settings.mentionMod(mods[i])} (${
                mods[i].get("mentionableId")
              })\n`;
            }
            if (description.length < 20) {
              description = lang.obj["settings_mods_show_none"];
            }
            break;
          }
          case "channels": { // /settings channels show
            title = lang.obj["settings_channels_show_title"];
            const channels = await db.listChannels(interaction.guildId!);
            for (let i = 0; i < channels.length; i++) {
              description += `<#${channels[i].get("channelId")}> (${
                channels[
                  i
                ].get("channelId")
              })\n`;
            }
            if (description.length < 20) {
              description = lang.obj["settings_channels_show_none"];
            }
            break;
          }
          case "language": { // /settings language show
            title = lang.obj["settings_language_show_title"];
            description = await db.getLanguageCode(interaction.guildId!);
            break;
          }
          case "username": { // /settings username show
            title = lang.obj["settings_username_show_title"];
            const usernameModeId = await db.getUsernameMode(
              interaction.guild!.id,
            );
            const usernameMode = Util.translateUsernameModeId(
              usernameModeId?.getDataValue("mode"),
              lang.obj,
            );
            description = usernameMode;
            break;
          }
          case "leaderboard": { // /settings leaderboard show
            title = lang.obj["settings_leaderboard_show_title"];
            const style = await db.getLeaderboardStyle(interaction.guildId!);
            description = lang.obj[`leaderboard_style_${style}`];
            break;
          }
          default: {
            title = lang.obj["error_invalid_subcommand_title"];
            description = lang.obj["error_invalid_subcommand_description"]
              .replace("<commandName>", interaction.commandName)
              .replace("<subcommandName>", subcommandgroup + " " + subcommand);
            break;
          }
        }
        await Util.editReply(interaction, title, description, lang);
        break;
      }
      case "set":
        switch (subcommandgroup) {
          case "language": { // /settings language set
            try {
              const language = interaction.options.getString("language");
              if (language) {
                if (Object.hasOwn(LANGUAGES, language)) {
                  await db.setLanguage(interaction.guild!.id, language);
                  await Util.editReply(
                    interaction,
                    lang.obj["settings_language_set_title_success"],
                    lang.obj["settings_language_set_description_success"],
                    lang,
                    CardColor.Success,
                  );
                } else {
                  await Util.editReply(
                    interaction,
                    lang.obj["settings_language_set_title_unavailable"],
                    lang.obj["settings_language_set_description_unavailable"],
                    lang,
                    CardColor.Error,
                  );
                }
              }
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_language_set_title_failed"],
                `${lang.obj["settings_language_set_description_failed"]}${err}`,
                lang,
                CardColor.Error,
              );
            }
            break;
          }
          case "leaderboard": { // /settings leaderboard set
            try {
              await db.setLeaderboardStyle(
                interaction.guildId!,
                interaction.options.getString("style", true),
              );
              await Util.editReply(
                interaction,
                lang.obj["settings_leaderboard_set_title_success"],
                lang.obj["settings_leaderboard_set_description_success"],
                lang,
                CardColor.Success,
              );
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_leaderboard_set_title_failed"],
                `${
                  lang.obj["settings_leaderboard_set_description_failed"]
                }${err}`,
                lang,
                CardColor.Error,
              );
            }
            break;
          }
          case "username": { // /settings username set
            try {
              const mode = interaction.options.getInteger("mode");
              if (mode != undefined && mode != null) {
                await db.setUsernameMode(interaction.guildId!, mode);
                await Util.editReply(
                  interaction,
                  lang.obj["settings_username_set_title_success"],
                  lang.obj["settings_username_set_description_success"],
                  lang,
                  CardColor.Success,
                );
              } else {
                await Util.editReply(
                  interaction,
                  lang.obj["settings_username_set_title_failed"],
                  `${
                    lang.obj["settings_username_set_description_failed"]
                  }mode = ${mode}`,
                  lang,
                  CardColor.Error,
                );
              }
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_username_set_title_failed"],
                `${lang.obj["settings_username_set_description_failed"]}${err}`,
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
                .replace(
                  "<subcommandName>",
                  subcommandgroup + " " + subcommand,
                ),
              lang,
              CardColor.Error,
            );
            break;
          }
        }
        break;
      case "unset":
        switch (subcommandgroup) {
          case "language": { // /settings language unset
            try {
              await db.unsetLanguage(interaction.guildId!);
              await Util.editReply(
                interaction,
                lang.obj["settings_language_unset_title_success"],
                lang.obj["settings_language_unset_description_success"],
                lang,
                CardColor.Success,
              );
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_language_unset_title_failed"],
                `${
                  lang.obj["settings_language_unset_description_failed"]
                }: ${err}`,
                lang,
                CardColor.Error,
              );
            }
            break;
          }
          case "leaderboard": { // /settings leaderboard unset
            try {
              await db.unsetLeaderboardStyle(interaction.guildId!);
              await Util.editReply(
                interaction,
                lang.obj["settings_leaderboard_unset_title_success"],
                lang.obj["settings_leaderboard_unset_description_success"],
                lang,
                CardColor.Success,
              );
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_leaderboard_unset_title_failed"],
                `${
                  lang.obj["settings_leaderboard_unset_description_failed"]
                }${err}`,
                lang,
                CardColor.Error,
              );
            }
            break;
          }
          case "username": { // /settings username unset
            try {
              await db.setUsernameMode(interaction.guildId!, 4);
              await Util.editReply(
                interaction,
                lang.obj["settings_username_unset_title_success"],
                lang.obj["settings_username_unset_description_success"],
                lang,
                CardColor.Success,
              );
            } catch (err) {
              await Util.editReply(
                interaction,
                lang.obj["settings_username_unset_title_failed"],
                `${
                  lang.obj["settings_username_unset_description_failed"]
                }: ${err}`,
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
                .replace(
                  "<subcommandName>",
                  subcommandgroup + " " + subcommand,
                ),
              lang,
              CardColor.Error,
            );
            break;
          }
        }
        break;
      case "reset": { // /settings reset
        try {
          await db.resetMods(interaction.guild!.id);
          await db.resetChannels(interaction.guild!.id);
          await db.setUsernameMode(interaction.guild!.id, 4);
          await db.unsetLeaderboardStyle(interaction.guild!.id);
          try {
            await db.unsetLanguage(interaction.guild!.id);
          } catch {
            // Reset succeeds even when the language row was already absent; the
            // user-facing result should reflect that all settings are now defaults.
          }
          await Util.editReply(
            interaction,
            lang.obj["settings_reset_title_success"],
            lang.obj["settings_reset_description_success"],
            lang,
            CardColor.Success,
          );
        } catch (err) {
          await Util.editReply(
            interaction,
            lang.obj["settings_reset_title_failed"],
            `${lang.obj["settings_reset_description_failed"]}${err}`,
            lang,
            CardColor.Error,
          );
        }
        break;
      }
      case "help": { // /settings ? help
        await interaction.editReply(helpMessage(
          lang,
          SETTINGS_HELP_TOPICS[subcommandgroup ?? ""] ?? ALL_SETTINGS_HELP,
        ));
        break;
      }
      default: {
        await Util.editReply(
          interaction,
          lang.obj["error_invalid_subcommand_title"],
          lang.obj["error_invalid_subcommand_description"]
            .replace("<commandName>", interaction.commandName)
            .replace("<subcommandName>", subcommandgroup + " " + subcommand),
          lang,
          CardColor.Error,
        );
        break;
      }
    }
  }

  /** Mentions a mod entry; the syntax differs for users and roles. */
  private static mentionMod(mod: Model): string {
    const id = mod.getDataValue("mentionableId");
    return mod.getDataValue("isUser") ? `<@${id}>` : `<@&${id}>`;
  }

  /**
   * Builds the card of `/settings show` with every setting of a guild.
   */
  private static async overview(
    guildId: string,
    db: Database,
    lang: { obj: { [key: string]: string } },
  ) {
    const [mods, channels, language, usernameMode, leaderboardStyle] =
      await Promise.all([
        db.listMods(guildId),
        db.listChannels(guildId),
        db.getLanguageCode(guildId),
        db.getUsernameMode(guildId),
        db.getLeaderboardStyle(guildId),
      ]);
    const sections = [
      [
        "🛡️",
        "settings_mods_show_title",
        joinWithinLimit(mods.map(Settings.mentionMod), "/settings mods show") ||
        lang.obj["settings_mods_show_none"],
      ],
      [
        "💬",
        "settings_channels_show_title",
        joinWithinLimit(
          channels.map((channel) => `<#${channel.getDataValue("channelId")}>`),
          "/settings channels show",
        ) || lang.obj["settings_channels_show_none"],
      ],
      ["🌐", "settings_language_show_title", language],
      [
        "👤",
        "settings_username_show_title",
        Util.translateUsernameModeId(
          usernameMode?.getDataValue("mode"),
          lang.obj,
        ),
      ],
      [
        "🏆",
        "settings_leaderboard_show_title",
        lang.obj[`leaderboard_style_${leaderboardStyle}`],
      ],
    ];
    return cardMessage(createCard(lang, {
      title: lang.obj["settings_show_title"],
      extend: (container) => {
        for (const [emoji, title, value] of sections) {
          container
            .addSeparatorComponents(new SeparatorBuilder())
            .addTextDisplayComponents(
              text(`### ${emoji} ${lang.obj[title]}\n${value}`),
            );
        }
      },
    }));
  }

  /**
   * Builds the Discord slash-command definition for `/settings`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.settings_name)
      .setNameLocalizations({
        de: deLocalizations.settings_name,
      })
      .setDescription(enLocalizations.settings_description)
      .setDescriptionLocalizations({
        de: deLocalizations.settings_description,
      })
      // Hide /settings from everyone but administrators (the owner always has
      // every permission). Server admins can change this under Server Settings
      // > Integrations; the check in settings() still decides who may use it.
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addSubcommandGroup((subcommandgroup) =>
        subcommandgroup
          .setName(enLocalizations.settings_mods_name)
          .setNameLocalizations({
            de: deLocalizations.settings_mods_name,
          })
          .setDescription(enLocalizations.settings_mods_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_mods_description,
          })
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_mods_add_name)
              .setNameLocalizations({
                de: deLocalizations.settings_mods_add_name,
              })
              .setDescription(enLocalizations.settings_mods_add_description)
              .setDescriptionLocalizations({
                de: deLocalizations.settings_mods_add_description,
              })
              .addMentionableOption((option) =>
                option
                  .setName(enLocalizations.settings_mods_add_mentionable_name)
                  .setNameLocalizations({
                    de: deLocalizations.settings_mods_add_mentionable_name,
                  })
                  .setDescription(
                    enLocalizations.settings_mods_add_mentionable_description,
                  )
                  .setDescriptionLocalizations({
                    de:
                      deLocalizations.settings_mods_add_mentionable_description,
                  })
                  .setRequired(true)
              )
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_mods_remove_name)
              .setNameLocalizations({
                de: deLocalizations.settings_mods_remove_name,
              })
              .setDescription(enLocalizations.settings_mods_remove_description)
              .setDescriptionLocalizations({
                de: deLocalizations.settings_mods_remove_description,
              })
              .addMentionableOption((option) =>
                option
                  .setName(
                    enLocalizations.settings_mods_remove_mentionable_name,
                  )
                  .setNameLocalizations({
                    de: deLocalizations.settings_mods_remove_mentionable_name,
                  })
                  .setDescription(
                    enLocalizations
                      .settings_mods_remove_mentionable_description,
                  )
                  .setDescriptionLocalizations({
                    de: deLocalizations
                      .settings_mods_remove_mentionable_description,
                  })
                  .setRequired(true)
              )
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_mods_show_name)
              .setNameLocalizations({
                de: deLocalizations.settings_mods_show_name,
              })
              .setDescription(enLocalizations.settings_mods_show_description)
              .setDescriptionLocalizations({
                de: deLocalizations.settings_mods_show_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_mods_help_name)
              .setNameLocalizations({
                de: deLocalizations.settings_mods_help_name,
              })
              .setDescription(enLocalizations.settings_mods_help_description)
              .setDescriptionLocalizations({
                de: deLocalizations.settings_mods_help_description,
              })
          )
      )
      .addSubcommandGroup((subcommandgroup) =>
        subcommandgroup
          .setName(enLocalizations.settings_channels_name)
          .setNameLocalizations({
            de: deLocalizations.settings_channels_name,
          })
          .setDescription(enLocalizations.settings_channels_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_channels_description,
          })
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_channels_add_name)
              .setNameLocalizations({
                de: deLocalizations.settings_channels_add_name,
              })
              .setDescription(enLocalizations.settings_channels_add_description)
              .setDescriptionLocalizations({
                de: deLocalizations.settings_channels_add_description,
              })
              .addChannelOption((option) =>
                option
                  .setName(enLocalizations.settings_channels_add_channel_name)
                  .setNameLocalizations({
                    de: deLocalizations.settings_channels_add_channel_name,
                  })
                  .setDescription(
                    enLocalizations.settings_channels_add_channel_description,
                  )
                  .setDescriptionLocalizations({
                    de:
                      deLocalizations.settings_channels_add_channel_description,
                  })
                  .setRequired(true)
              )
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_channels_remove_name)
              .setNameLocalizations({
                de: deLocalizations.settings_channels_remove_name,
              })
              .setDescription(
                enLocalizations.settings_channels_remove_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_channels_remove_description,
              })
              .addChannelOption((option) =>
                option
                  .setName(
                    enLocalizations.settings_channels_remove_channel_name,
                  )
                  .setNameLocalizations({
                    de: deLocalizations.settings_channels_remove_channel_name,
                  })
                  .setDescription(
                    enLocalizations
                      .settings_channels_remove_channel_description,
                  )
                  .setDescriptionLocalizations({
                    de: deLocalizations
                      .settings_channels_remove_channel_description,
                  })
                  .setRequired(true)
              )
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_channels_show_name)
              .setNameLocalizations({
                de: deLocalizations.settings_channels_show_name,
              })
              .setDescription(
                enLocalizations.settings_channels_show_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_channels_show_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_channels_help_name)
              .setNameLocalizations({
                de: deLocalizations.settings_channels_help_name,
              })
              .setDescription(
                enLocalizations.settings_channels_help_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_channels_help_description,
              })
          )
      )
      .addSubcommandGroup((subcommandgroup) =>
        subcommandgroup
          .setName(enLocalizations.settings_language_name)
          .setNameLocalizations({
            de: deLocalizations.settings_language_name,
          })
          .setDescription(enLocalizations.settings_language_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_language_description,
          })
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_language_set_name)
              .setNameLocalizations({
                de: deLocalizations.settings_language_set_name,
              })
              .setDescription(enLocalizations.settings_language_set_description)
              .setDescriptionLocalizations({
                de: deLocalizations.settings_language_set_description,
              })
              .addStringOption((option) =>
                option
                  .setName(enLocalizations.settings_language_set_language_name)
                  .setNameLocalizations({
                    de: deLocalizations.settings_language_set_language_name,
                  })
                  .setDescription(
                    enLocalizations.settings_language_set_language_description,
                  )
                  .setDescriptionLocalizations({
                    de: deLocalizations
                      .settings_language_set_language_description,
                  })
                  .setRequired(true)
                  .setChoices(
                    ...Object.entries(LANGUAGES).map(([value, name]) => ({
                      name,
                      value,
                    })),
                  )
              )
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_language_unset_name)
              .setNameLocalizations({
                de: deLocalizations.settings_language_unset_name,
              })
              .setDescription(
                enLocalizations.settings_language_unset_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_language_unset_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_language_show_name)
              .setNameLocalizations({
                de: deLocalizations.settings_language_show_name,
              })
              .setDescription(
                enLocalizations.settings_language_show_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_language_show_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_language_help_name)
              .setNameLocalizations({
                de: deLocalizations.settings_language_help_name,
              })
              .setDescription(
                enLocalizations.settings_language_help_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_language_help_description,
              })
          )
      )
      .addSubcommandGroup((subcommandgroup) =>
        subcommandgroup
          .setName(enLocalizations.settings_username_name)
          .setNameLocalizations({
            de: deLocalizations.settings_username_name,
          })
          .setDescription(enLocalizations.settings_username_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_username_description,
          })
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_username_set_name)
              .setNameLocalizations({
                de: deLocalizations.settings_username_set_name,
              })
              .setDescription(enLocalizations.settings_username_set_description)
              .setDescriptionLocalizations({
                de: deLocalizations.settings_username_set_description,
              })
              .addIntegerOption((option) =>
                option
                  .setName(enLocalizations.settings_username_set_mode_name)
                  .setNameLocalizations({
                    de: deLocalizations.settings_username_set_mode_name,
                  })
                  .setDescription(
                    enLocalizations.settings_username_set_mode_description,
                  )
                  .setDescriptionLocalizations({
                    de: deLocalizations.settings_username_set_mode_description,
                  })
                  .setRequired(true)
                  .addChoices(
                    {
                      name: Util.translateUsernameModeId(0, enLocalizations),
                      name_localizations: {
                        de: Util.translateUsernameModeId(0, deLocalizations),
                      },
                      value: 0,
                    },
                    {
                      name: Util.translateUsernameModeId(1, enLocalizations),
                      name_localizations: {
                        de: Util.translateUsernameModeId(1, deLocalizations),
                      },
                      value: 1,
                    },
                    {
                      name: Util.translateUsernameModeId(2, enLocalizations),
                      name_localizations: {
                        de: Util.translateUsernameModeId(2, deLocalizations),
                      },
                      value: 2,
                    },
                    {
                      name: Util.translateUsernameModeId(3, enLocalizations),
                      name_localizations: {
                        de: Util.translateUsernameModeId(3, deLocalizations),
                      },
                      value: 3,
                    },
                    {
                      name: Util.translateUsernameModeId(4, enLocalizations),
                      name_localizations: {
                        de: Util.translateUsernameModeId(4, deLocalizations),
                      },
                      value: 4,
                    },
                  )
              )
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_username_unset_name)
              .setNameLocalizations({
                de: deLocalizations.settings_username_unset_name,
              })
              .setDescription(
                enLocalizations.settings_username_unset_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_username_unset_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_username_show_name)
              .setNameLocalizations({
                de: deLocalizations.settings_username_show_name,
              })
              .setDescription(
                enLocalizations.settings_username_show_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_username_show_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_username_help_name)
              .setNameLocalizations({
                de: deLocalizations.settings_username_help_name,
              })
              .setDescription(
                enLocalizations.settings_username_help_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_username_help_description,
              })
          )
      )
      .addSubcommandGroup((subcommandgroup) =>
        subcommandgroup
          .setName(enLocalizations.settings_leaderboard_name)
          .setNameLocalizations({
            de: deLocalizations.settings_leaderboard_name,
          })
          .setDescription(enLocalizations.settings_leaderboard_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_leaderboard_description,
          })
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_leaderboard_set_name)
              .setNameLocalizations({
                de: deLocalizations.settings_leaderboard_set_name,
              })
              .setDescription(
                enLocalizations.settings_leaderboard_set_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_leaderboard_set_description,
              })
              .addStringOption((option) =>
                option
                  .setName(enLocalizations.settings_leaderboard_set_style_name)
                  .setNameLocalizations({
                    de: deLocalizations.settings_leaderboard_set_style_name,
                  })
                  .setDescription(
                    enLocalizations.settings_leaderboard_set_style_description,
                  )
                  .setDescriptionLocalizations({
                    de: deLocalizations
                      .settings_leaderboard_set_style_description,
                  })
                  .setRequired(true)
                  .setChoices(
                    ...LEADERBOARD_STYLES.map((style) => ({
                      name: enLocalizations[`leaderboard_style_${style}`],
                      name_localizations: {
                        de: deLocalizations[`leaderboard_style_${style}`],
                      },
                      value: style,
                    })),
                  )
              )
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_leaderboard_unset_name)
              .setNameLocalizations({
                de: deLocalizations.settings_leaderboard_unset_name,
              })
              .setDescription(
                enLocalizations.settings_leaderboard_unset_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_leaderboard_unset_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_leaderboard_show_name)
              .setNameLocalizations({
                de: deLocalizations.settings_leaderboard_show_name,
              })
              .setDescription(
                enLocalizations.settings_leaderboard_show_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_leaderboard_show_description,
              })
          )
          .addSubcommand((subcommand) =>
            subcommand
              .setName(enLocalizations.settings_leaderboard_help_name)
              .setNameLocalizations({
                de: deLocalizations.settings_leaderboard_help_name,
              })
              .setDescription(
                enLocalizations.settings_leaderboard_help_description,
              )
              .setDescriptionLocalizations({
                de: deLocalizations.settings_leaderboard_help_description,
              })
          )
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.settings_show_name)
          .setNameLocalizations({
            de: deLocalizations.settings_show_name,
          })
          .setDescription(enLocalizations.settings_show_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_show_description,
          })
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.settings_reset_name)
          .setNameLocalizations({
            de: deLocalizations.settings_reset_name,
          })
          .setDescription(enLocalizations.settings_reset_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_reset_description,
          })
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.settings_help_name)
          .setNameLocalizations({
            de: deLocalizations.settings_help_name,
          })
          .setDescription(enLocalizations.settings_help_description)
          .setDescriptionLocalizations({
            de: deLocalizations.settings_help_description,
          })
      );
  }
}

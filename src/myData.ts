/**
 * Implements `/my-data`, which lets any user download or delete the data the
 * bot stores about them (GDPR right of access and right to erasure).
 */
import { Buffer } from "node:buffer";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  ComponentType,
  FileBuilder,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { CardColor, cardMessage, createCard } from "./card.ts";
import Language from "./language.ts";
import Util from "./util.ts";
import Database from "./data/postgres.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

type Lang = Awaited<ReturnType<typeof Language.getLanguage>>;
type UserData = Awaited<ReturnType<Database["getUserData"]>>;

/** Custom ids of the delete confirmation buttons. */
export const DELETE_CONFIRM_ID = "myDataDeleteConfirm";
export const DELETE_CANCEL_ID = "myDataDeleteCancel";

/** How long the delete confirmation buttons wait for a click. */
export const DELETE_CONFIRM_TIMEOUT_MS = 60_000;

/**
 * Environment variable with the id of an optional channel where downloads and
 * deletions are logged. Unset or empty turns logging off.
 */
export const LOG_CHANNEL_ENV = "MY_DATA_LOG_CHANNEL_ID";

export default class MyData {
  /**
   * Handles `/my-data download` and `/my-data delete`.
   *
   * All replies are ephemeral, so only the invoking user sees their data. The
   * command covers every guild, because one operator's database holds the
   * data of all guilds the bot is in, and it also works in a direct message to
   * the bot, so users can reach it after leaving a server.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database holding the user's data.
   */
  static async myData(
    interaction: ChatInputCommandInteraction,
    db: Database,
  ) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const lang = interaction.guildId
      ? await Language.getLanguage(interaction.guildId, db)
      : await Language.getLanguageByCode();
    switch (interaction.options.getSubcommand()) {
      case "download":
        await MyData.download(interaction, db, lang);
        break;
      case "delete":
        await MyData.delete(interaction, db, lang);
        break;
    }
  }

  /**
   * Replies with the user's data as an attached JSON file.
   */
  private static async download(
    interaction: ChatInputCommandInteraction,
    db: Database,
    lang: Lang,
  ) {
    const userId = interaction.user.id;
    const data = await db.getUserData(userId);
    if (MyData.isEmpty(data)) {
      await Util.editReply(
        interaction,
        lang.obj["my_data_nothing_stored_title"],
        lang.obj["my_data_nothing_stored_description"],
        lang,
      );
      return;
    }
    const json = JSON.stringify(
      {
        userId,
        exportedAt: new Date().toISOString(),
        scores: data.scores,
        moderatorEntries: data.modEntries,
        delays: data.delays,
        timeouts: data.timeouts,
      },
      null,
      2,
    );
    const file = new AttachmentBuilder(Buffer.from(json, "utf8"), {
      name: `my-data-${userId}.json`,
    });
    await interaction.editReply({
      ...cardMessage(createCard(lang, {
        title: lang.obj["my_data_download_title"],
        description: MyData.fillCounts(
          lang.obj["my_data_download_description"],
          data.scores.length,
          data.modEntries.length,
          data.delays.length + data.timeouts.length,
        ),
        // Components V2 messages only show attachments a component refers to.
        extend: (container) =>
          container.addFileComponents(
            new FileBuilder().setURL(`attachment://${file.name}`),
          ),
      })),
      files: [file],
    });
    await MyData.log(interaction, "downloaded");
  }

  /**
   * Asks the user to confirm, then deletes their data.
   */
  private static async delete(
    interaction: ChatInputCommandInteraction,
    db: Database,
    lang: Lang,
  ) {
    const data = await db.getUserData(interaction.user.id);
    if (MyData.isEmpty(data)) {
      await Util.editReply(
        interaction,
        lang.obj["my_data_nothing_stored_title"],
        lang.obj["my_data_nothing_stored_description"],
        lang,
      );
      return;
    }
    const buttons = new ActionRowBuilder<ButtonBuilder>().setComponents(
      new ButtonBuilder()
        .setCustomId(DELETE_CONFIRM_ID)
        .setLabel(lang.obj["my_data_delete_confirm_button"])
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(DELETE_CANCEL_ID)
        .setLabel(lang.obj["my_data_delete_cancel_button"])
        .setStyle(ButtonStyle.Secondary),
    );
    const prompt = await interaction.editReply(cardMessage(createCard(lang, {
      title: lang.obj["my_data_delete_confirm_title"],
      description: MyData.fillCounts(
        lang.obj["my_data_delete_confirm_description"],
        data.scores.length,
        data.modEntries.length,
        data.delays.length + data.timeouts.length,
      ),
      color: CardColor.Error,
      extend: (container) => container.addActionRowComponents(buttons),
    })));
    const click = await prompt.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: (i) => i.user.id === interaction.user.id,
      time: DELETE_CONFIRM_TIMEOUT_MS,
    }).catch((err) => {
      // Not clicking in time is expected and ends in a collector error.
      if (err?.code !== "InteractionCollectorError") throw err;
      return null;
    });
    if (!click) {
      await interaction.editReply(
        cardMessage(
          createCard(lang, {
            title: lang.obj["my_data_delete_timeout_title"],
            description: lang.obj["my_data_delete_timeout_description"],
          }),
        ),
      );
      return;
    }
    if (click.customId !== DELETE_CONFIRM_ID) {
      await click.update(
        cardMessage(
          createCard(lang, {
            title: lang.obj["my_data_delete_cancelled_title"],
            description: lang.obj["my_data_delete_cancelled_description"],
          }),
        ),
      );
      return;
    }
    const deleted = await db.deleteUserData(interaction.user.id);
    await click.update(
      cardMessage(
        createCard(lang, {
          title: lang.obj["my_data_delete_success_title"],
          description: MyData.fillCounts(
            lang.obj["my_data_delete_success_description"],
            deleted.scores,
            deleted.modEntries,
            deleted.restrictions,
          ),
        }),
      ),
    );
    await MyData.log(interaction, "deleted");
  }

  /**
   * Posts "<user> downloaded/deleted their data" to the channel named by
   * {@link LOG_CHANNEL_ENV}, if it is set. A failure is only written to the
   * console, so it never affects the user's request.
   */
  private static async log(
    interaction: ChatInputCommandInteraction,
    action: "downloaded" | "deleted",
  ) {
    const channelId = Deno.env.get(LOG_CHANNEL_ENV)?.trim();
    if (!channelId) return;
    const { user } = interaction;
    const content = `<@${user.id}> (${user.tag}) ${action} their data`;
    try {
      const channel = await interaction.client.channels.fetch(channelId);
      if (!channel?.isSendable()) {
        throw new Error("channel not found or the bot cannot send there");
      }
      // Show the mention without pinging the user.
      await channel.send({ content, allowedMentions: { parse: [] } });
    } catch (err) {
      console.error(
        `Could not log to ${LOG_CHANNEL_ENV} channel ${channelId}: ${content}`,
        err,
      );
    }
  }

  /** Whether nothing is stored about the user. */
  private static isEmpty(data: UserData): boolean {
    return Object.values(data).every((rows) => rows.length === 0);
  }

  /**
   * Fills the `{scores}`, `{mods}` and `{restrictions}` placeholders of a
   * localized string.
   */
  private static fillCounts(
    text: string,
    scores: number,
    mods: number,
    restrictions: number,
  ) {
    return text
      .replace("{scores}", String(scores))
      .replace("{mods}", String(mods))
      .replace("{restrictions}", String(restrictions));
  }

  /**
   * Builds the Discord slash-command definition for `/my-data`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.my_data_name)
      .setNameLocalizations({
        de: deLocalizations.my_data_name,
      })
      .setDescription(enLocalizations.my_data_description)
      .setDescriptionLocalizations({
        de: deLocalizations.my_data_description,
      })
      // Also usable in a direct message to the bot, for users who are no
      // longer in a server that has it.
      .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.my_data_download_name)
          .setNameLocalizations({
            de: deLocalizations.my_data_download_name,
          })
          .setDescription(enLocalizations.my_data_download_description)
          .setDescriptionLocalizations({
            de: deLocalizations.my_data_download_description,
          })
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.my_data_delete_name)
          .setNameLocalizations({
            de: deLocalizations.my_data_delete_name,
          })
          .setDescription(enLocalizations.my_data_delete_description)
          .setDescriptionLocalizations({
            de: deLocalizations.my_data_delete_description,
          })
      );
  }
}

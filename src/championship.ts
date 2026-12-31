/**
 * Implements the `/mod championship` subcommand group, which ends the current
 * championship: it announces the champion and clears the leaderboard.
 */
import {
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  ComponentType,
  SlashCommandSubcommandGroupBuilder,
} from "discord.js";
import type { Model } from "sequelize";
import Database from "./data/postgres.ts";
import Language from "./language.ts";
import { CardColor, cardMessage, createCard } from "./card.ts";
import Leaderboard from "./leaderboard.ts";
import Util from "./util.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

/** Custom ids of the confirmation buttons. */
export const CHAMPIONSHIP_CONFIRM_ID = "championshipConfirm";
export const CHAMPIONSHIP_CANCEL_ID = "championshipCancel";

/** How long the confirmation buttons wait for a click. */
const CONFIRM_TIMEOUT_MS = 60_000;

/** Gold accent of the champion announcement. */
const CHAMPION_COLOR = 0xffd700;

/** Most champions named on a tie, so the message stays within Discord's limit. */
const MAX_CHAMPIONS = 10;

export default class Championship {
  /**
   * Handles `/mod championship` subcommands.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to resolve the guild language.
   * @returns A promise that resolves after the championship reply is edited.
   */
  static async championship(
    interaction: ChatInputCommandInteraction,
    db: Database,
  ) {
    const lang = await Language.getLanguage(interaction.guildId!, db);
    const subcommand = interaction.options.getSubcommand();
    switch (subcommand) {
      case "new":
        try {
          await Championship.newChampionship(interaction, db, lang);
        } catch (err) {
          console.error(err);
          await Util.editReply(
            interaction,
            lang.obj["mod_championship_new_title_failed"],
            `${lang.obj["mod_championship_new_description_failed"]}${err}`,
            lang,
            CardColor.Error,
          );
        }
        break;
      default:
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

  /**
   * Asks the mod to confirm, posts the final leaderboard with the champion for
   * everyone to see, then deletes all scores of the guild.
   */
  private static async newChampionship(
    interaction: ChatInputCommandInteraction,
    db: Database,
    lang: { code: string; obj: { [key: string]: string } },
  ) {
    const replyNoScores = () =>
      Util.editReply(
        interaction,
        lang.obj["mod_championship_new_title_failed"],
        lang.obj["mod_championship_new_no_scores"],
        lang,
        CardColor.Error,
      );
    if ((await db.getScores(interaction.guildId!)).length === 0) {
      await replyNoScores();
      return;
    }
    if (!(await Championship.confirm(interaction, lang))) return;
    // Read the scores after the confirmation, because players can still catch
    // Pokemon while the mod decides, or another mod can end the championship.
    const scores = await db.getScores(interaction.guildId!);
    if (scores.length === 0) {
      await replyNoScores();
      return;
    }
    const { card: leaderboard, files } = await Leaderboard.buildCard(
      interaction,
      scores,
      db,
      lang,
    );
    const message = cardMessage(Championship.championCard(scores, lang));
    await interaction.followUp({
      ...message,
      components: [...message.components, leaderboard],
      files,
    });
    // Only delete the scores once their final state is posted.
    await db.resetScores(interaction.guildId!);
    await Util.editReply(
      interaction,
      lang.obj["mod_championship_new_title_success"],
      lang.obj["mod_championship_new_description_success"],
      lang,
      CardColor.Success,
    );
  }

  /**
   * Asks the mod to confirm with a button. The prompt is replaced by the
   * outcome, which also removes the buttons.
   *
   * @returns True when the mod confirmed in time.
   */
  private static async confirm(
    interaction: ChatInputCommandInteraction,
    lang: { obj: { [key: string]: string } },
  ): Promise<boolean> {
    const prompt = await interaction.editReply(cardMessage(createCard(lang, {
      title: lang.obj["mod_championship_confirm_title"],
      description: lang.obj["mod_championship_confirm_description"],
      color: CardColor.Error,
      extend: (container) =>
        container.addActionRowComponents((row) =>
          row.setComponents(
            new ButtonBuilder()
              .setCustomId(CHAMPIONSHIP_CONFIRM_ID)
              .setLabel(lang.obj["mod_championship_confirm_button"])
              .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
              .setCustomId(CHAMPIONSHIP_CANCEL_ID)
              .setLabel(lang.obj["mod_championship_cancel_button"])
              .setStyle(ButtonStyle.Secondary),
          )
        ),
    })));
    const click = await prompt.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: (i) => i.user.id === interaction.user.id,
      time: CONFIRM_TIMEOUT_MS,
    }).catch((err) => {
      // Not clicking in time is expected and ends in a collector error.
      if (err?.code !== "InteractionCollectorError") throw err;
      return null;
    });
    const outcome = (title: string, description: string) =>
      cardMessage(createCard(lang, {
        title: lang.obj[title],
        description: lang.obj[description],
      }));
    if (!click) {
      await interaction.editReply(outcome(
        "mod_championship_cancelled_title",
        "mod_championship_timeout_description",
      ));
      return false;
    }
    if (click.customId !== CHAMPIONSHIP_CONFIRM_ID) {
      await click.update(outcome(
        "mod_championship_cancelled_title",
        "mod_championship_cancelled_description",
      ));
      return false;
    }
    await click.update(
      outcome("championship", "mod_championship_new_in_progress"),
    );
    return true;
  }

  /** Announces the player with the highest score, or all of them on a tie. */
  private static championCard(
    scores: Model[],
    lang: { obj: { [key: string]: string } },
  ) {
    const score = scores[0].getDataValue("score");
    const champions = scores
      .filter((row) => row.getDataValue("score") === score)
      .slice(0, MAX_CHAMPIONS)
      .map((row) => `<@${row.getDataValue("userId")}>`);
    return createCard(lang, {
      title: `🏆 ${lang.obj["mod_championship_champion_title"]}`,
      description: lang.obj["mod_championship_champion_description"]
        .replace("<champion>", champions.join(", "))
        .replace("<score>", String(score)),
      color: CHAMPION_COLOR,
    });
  }

  /**
   * Builds the Discord slash-command subcommand group for `/mod championship`.
   *
   * @param subcommandgroup The builder supplied by the parent `/mod` command.
   * @returns The same builder populated with localized championship subcommands.
   */
  static getRegisterObject(
    subcommandgroup: SlashCommandSubcommandGroupBuilder,
  ): SlashCommandSubcommandGroupBuilder {
    return subcommandgroup
      .setName(enLocalizations.championship_name)
      .setNameLocalizations({
        de: deLocalizations.championship_name,
      })
      .setDescription(enLocalizations.championship_description)
      .setDescriptionLocalizations({
        de: deLocalizations.championship_description,
      })
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.championship_new_name)
          .setNameLocalizations({
            de: deLocalizations.championship_new_name,
          })
          .setDescription(enLocalizations.championship_new_description)
          .setDescriptionLocalizations({
            de: deLocalizations.championship_new_description,
          })
      );
  }
}

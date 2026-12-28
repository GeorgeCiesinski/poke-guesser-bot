/**
 * Implements the `/leaderboard` command, including the localized rank card and
 * the table formatting for lower-ranked players.
 */
import {
  ChatInputCommandInteraction,
  ContainerBuilder,
  escapeMarkdown,
  SeparatorBuilder,
  SlashCommandBuilder,
} from "discord.js";
import type { Model } from "sequelize";
import { cardMessage, createCard, text } from "./card.ts";
import Database from "./data/postgres.ts";
import Language from "./language.ts";
import Util from "./util.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

/** Lowest rank shown. */
const MAX_RANKS = 20;

type Entry = { rank: number; name: string; score: number; avatarUrl: string };

export default class Leaderboard {
  /**
   * Displays the guild leaderboard with a champion, elite four, and runner-up
   * table when enough scores exist.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to fetch scores and username display settings.
   * @returns A promise that resolves after the leaderboard reply is edited.
   */
  static async leaderboard(
    interaction: ChatInputCommandInteraction,
    db: Database,
  ) {
    await interaction.deferReply(); // PokeBot is thinking
    const lang = await Language.getLanguage(interaction.guildId!, db);
    const scores = await db.getScores(interaction.guildId!);
    await interaction.editReply(
      cardMessage(await Leaderboard.buildCard(interaction, scores, db, lang)),
    );
  }

  /**
   * Builds the leaderboard card.
   *
   * @param interaction The interaction whose guild the scores belong to.
   * @param scores The guild's score rows, highest first.
   * @param db The database used to fetch the username display setting.
   * @param lang The localized strings of the guild.
   */
  static async buildCard(
    interaction: ChatInputCommandInteraction,
    scores: Model[],
    db: Database,
    lang: { obj: { [key: string]: string } },
  ): Promise<ContainerBuilder> {
    const usernameMode = (
      await db.getUsernameMode(interaction.guildId!)
    )?.getDataValue("mode");
    const entries: Entry[] = [];
    for (let i = 0; i < Math.min(MAX_RANKS, scores.length); i++) {
      const member = await Util.findMember(
        interaction,
        scores[i].getDataValue("userId"),
      );
      // Users who left the server are hidden, but keep their rank.
      if (!member) continue;
      entries.push({
        rank: i + 1,
        name: Util.getCorrectUsernameFormat(usernameMode, member),
        score: scores[i].getDataValue("score"),
        avatarUrl: member.displayAvatarURL(),
      });
    }
    return createCard(lang, {
      title: lang.obj["leaderboard_title"],
      description: lang.obj["leaderboard_description"],
      extend: (container) =>
        Leaderboard.addRanks(container, entries, scores.length === 0, lang),
    });
  }

  /** Adds the champion, elite four and runner-up sections that have entries. */
  private static addRanks(
    container: ContainerBuilder,
    entries: Entry[],
    isEmpty: boolean,
    lang: { obj: { [key: string]: string } },
  ) {
    const caught = (entry: Entry) =>
      lang.obj["leaderboard_score_value"].replace(
        "<score>",
        String(entry.score),
      );
    // Replacer functions, because names may contain patterns such as "$&".
    const ranked = (entry: Entry) =>
      lang.obj["leaderboard_score_name"]
        .replace("<placement>", String(entry.rank))
        .replace("<username>", () => escapeMarkdown(entry.name));

    const champion = entries.find((entry) => entry.rank === 1);
    const championHeading = `### 🏆 ${lang.obj["leaderboard_champion"]}`;
    if (champion) {
      container
        .addSeparatorComponents(new SeparatorBuilder())
        .addSectionComponents((section) =>
          section
            .addTextDisplayComponents(
              text(
                `${championHeading}\n**${ranked(champion)}**\n${
                  caught(champion)
                }`,
              ),
            )
            .setThumbnailAccessory((thumbnail) =>
              thumbnail.setURL(champion.avatarUrl)
            )
        );
    } else if (isEmpty) {
      container
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(
          text(
            `${championHeading}\n${
              lang.obj["leaderboard_position_not_claimed"]
            }`,
          ),
        );
    }

    const eliteFour = entries.filter(({ rank }) => rank > 1 && rank <= 5);
    if (eliteFour.length > 0) {
      const medals: Record<number, string> = { 2: "🥈", 3: "🥉" };
      const lines = eliteFour.map((entry) =>
        `${medals[entry.rank] ?? "🏅"} **${ranked(entry)}** · ${caught(entry)}`
      );
      container
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(
          text(
            `### ${lang.obj["leaderboard_elite_four"]}\n${lines.join("\n")}`,
          ),
        );
    }

    const runnerUps = entries.filter(({ rank }) => rank > 5);
    if (runnerUps.length > 0) {
      container
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(
          text(
            `### ${lang.obj["leaderboard_runnerups"]}\n${
              Leaderboard.formatTable(runnerUps)
            }`,
          ),
        );
    }
  }

  /** Formats ranks as a code block with aligned columns. */
  private static formatTable(entries: Entry[]): string {
    // A backtick in a name could end the code block early.
    const names = entries.map(({ name }) => name.replaceAll("`", "'"));
    const width = Math.max(...names.map((name) => name.length));
    const rows = entries.map(({ rank, score }, i) =>
      `${String(rank).padEnd(2)} | ${names[i].padEnd(width)} | ${score}`
    );
    return `\`\`\`\n${rows.join("\n")}\n\`\`\``;
  }

  /**
   * Builds the Discord slash-command definition for `/leaderboard`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.leaderboard_name)
      .setNameLocalizations({
        de: deLocalizations.leaderboard_name,
      })
      .setDescription(enLocalizations.leaderboard_description)
      .setDescriptionLocalizations({
        de: deLocalizations.leaderboard_description,
      });
  }
}

/**
 * Implements `/lightning`, a chained encounter mode that starts another Pokemon
 * after each successful catch until the configured loop count is exhausted.
 */
import {
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
  SlashCommandBuilder,
} from "discord.js";
import Database from "./data/postgres.ts";
import { startEncounter } from "./encounter.ts";
import Language from "./language.ts";
import { CardColor, cardMessage, createCard } from "./card.ts";
import Util from "./util.ts";
import Explore from "./explore.ts";
import enLocalizations from "./languages/slash-commands/en.json" with {
  type: "json",
};
import deLocalizations from "./languages/slash-commands/de.json" with {
  type: "json",
};

export default class Lightning {
  /**
   * Starts a lightning round and immediately posts its first encounter when the
   * invoker is a configured moderator.
   *
   * @param interaction The Discord slash-command interaction.
   * @param db The database used to verify mods and persist remaining loops.
   * @returns A promise that resolves after the first encounter is posted or denied.
   */
  static async lightning(
    interaction: ChatInputCommandInteraction,
    db: Database,
  ) {
    const lang = await Language.getLanguage(interaction.guildId!, db);
    // Check before persisting loop state: otherwise a denied request would leave
    // loops behind that chain encounters after the next mod-started catch.
    if (!(await Util.deferForModerator(interaction, db, lang, "lightning"))) {
      return;
    }

    // Discord enforces the option's min value, but don't rely on it: a count
    // below 1 would store a negative (truthy) remaining count and chain anyway.
    const loops = interaction.options.getInteger("loops");
    if (loops === null || !Number.isInteger(loops) || loops < 1) {
      await Util.editReply(
        interaction,
        lang.obj["lightning_invalid_loops_title"],
        lang.obj["lightning_invalid_loops_description"],
        lang,
        CardColor.Error,
      );
      return;
    }
    const remainingLoops = loops - 1;

    console.log(
      `Lightning round started: guild=${interaction.guildId}, channel=${interaction.channelId}, loops=${loops}, remainingLoops=${remainingLoops}`,
    );

    await db.setLightningLoops(
      interaction.guildId!,
      interaction.channelId!,
      remainingLoops,
    );
    if (!(await Explore.start(interaction, db, lang))) {
      await db.unsetLightningLoops(
        interaction.guildId!,
        interaction.channelId!,
      );
    }
  }

  /**
   * Continues or ends an active lightning round after an encounter is resolved.
   *
   * @param interaction The interaction from the catch or reveal flow.
   * @param db The database used to read and update remaining loops.
   * @returns A promise that resolves after lightning state is updated.
   */
  static async checkLightning(
    interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
    db: Database,
  ) {
    let loops = await db.getLightningLoops(
      interaction.guildId!,
      interaction.channelId!,
    );
    if (loops) {
      console.log(
        `Lightning round continuing: guild=${interaction.guildId}, channel=${interaction.channelId}, loopsRemainingBefore=${loops}`,
      );

      // Generate the next encounter before decrementing so the stored loop count
      // tracks the number of follow-up encounters still available.
      try {
        await Lightning.explore(interaction, db);
      } catch (err) {
        console.error("Ending the lightning round after an error:", err);
        await Lightning.abort(interaction, db);
        return;
      }

      loops -= 1;
      if (loops > 0) {
        await db.setLightningLoops(
          interaction.guildId!,
          interaction.channelId!,
          loops,
        );

        console.log(
          `Lightning round loops remaining: guild=${interaction.guildId}, channel=${interaction.channelId}, loopsRemaining=${loops}`,
        );
      } else {
        await db.unsetLightningLoops(
          interaction.guildId!,
          interaction.channelId!,
        );

        console.log(
          `Lightning round ended: guild=${interaction.guildId}, channel=${interaction.channelId}`,
        );
      }
    }
  }

  /**
   * Posts a lightning encounter without rechecking moderator permissions.
   *
   * @param interaction The deferred command or modal interaction.
   * @param db The database used to store encounter names and artwork.
   * @returns A promise that resolves after the encounter follow-up is sent.
   */
  static async explore(
    interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
    db: Database,
  ) {
    const lang = await Language.getLanguage(interaction.guildId!, db);
    await startEncounter(
      interaction,
      db,
      lang,
      (message) => interaction.followUp(message),
    );
  }

  /** Ends a round that can't continue and tells the players in the channel. */
  private static async abort(
    interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
    db: Database,
  ) {
    await db.unsetLightningLoops(interaction.guildId!, interaction.channelId!);
    const lang = await Language.getLanguage(interaction.guildId!, db);
    await interaction.followUp(cardMessage(createCard(lang, {
      title: lang.obj["lightning_aborted_title"],
      description: lang.obj["lightning_aborted_description"],
      color: CardColor.Error,
    })));
  }

  /**
   * Builds the Discord slash-command definition for `/lightning`.
   *
   * @returns The localized slash-command builder.
   */
  static getRegisterObject() {
    return new SlashCommandBuilder()
      .setName(enLocalizations.lightning_name)
      .setNameLocalizations({
        de: deLocalizations.lightning_name,
      })
      .setDescription(enLocalizations.lightning_description)
      .setDescriptionLocalizations({
        de: deLocalizations.lightning_description,
      })
      .addSubcommand((subcommand) =>
        subcommand
          .setName(enLocalizations.lightning_start_name)
          .setNameLocalizations({
            de: deLocalizations.lightning_start_name,
          })
          .setDescription(enLocalizations.lightning_start_description)
          .setDescriptionLocalizations({
            de: deLocalizations.lightning_start_description,
          })
          .addIntegerOption((option) =>
            option
              .setName(enLocalizations.lightning_start_loops_name)
              .setNameLocalizations({
                de: deLocalizations.lightning_start_loops_name,
              })
              .setDescription(enLocalizations.lightning_start_loops_description)
              .setDescriptionLocalizations({
                de: deLocalizations.lightning_start_loops_description,
              })
              .setMinValue(1)
              .setRequired(true)
          )
      );
  }
}

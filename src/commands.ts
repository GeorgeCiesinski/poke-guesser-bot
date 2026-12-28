/**
 * Exposes the bot's command registry and forwards command handlers from their
 * individual modules through one importable facade.
 */
import { ApplicationIntegrationType, InteractionContextType } from "discord.js";
import Help from "./help.ts";
import Settings from "./settings.ts";
import Leaderboard from "./leaderboard.ts";
import Score from "./score.ts";
import Explore from "./explore.ts";
import Lightning from "./lightning.ts";
import Reveal from "./reveal.ts";
import Mod from "./mod.ts";
import Catch from "./catch.ts";
import MyData from "./myData.ts";

export default class Commands {
  /**
   * Builds the slash-command registration payload for every command module.
   *
   * Commands are limited to servers unless they set their own contexts:
   * handleInteraction ignores interactions without a guild, so offering them
   * in DMs only leads to commands that never answer. `/my-data` is the
   * exception, because users must reach their data from a DM too.
   *
   * Every command is a guild install, which is also what Discord assumes
   * when this is unset. Setting it keeps the registry equal to what Discord
   * stores, so the startup sync can tell that nothing changed.
   *
   * @returns The command builders submitted to Discord during registration.
   */
  static getRegisterArray() {
    const commands = [
      Help.getRegisterObject(),
      Settings.getRegisterObject(),
      Leaderboard.getRegisterObject(),
      Score.getRegisterObject(),
      Explore.getRegisterObject(),
      Lightning.getRegisterObject(),
      Reveal.getRegisterObject(),
      Mod.getRegisterObject(),
      MyData.getRegisterObject(),
    ];
    for (const command of commands) {
      if (!command.contexts?.length) {
        command.setContexts(InteractionContextType.Guild);
      }
      command.setIntegrationTypes(ApplicationIntegrationType.GuildInstall);
    }
    return commands;
  }

  /** Handles the `/help` command. */
  static help = Help.help;

  /** Handles the `/settings` command. */
  static settings = Settings.settings;

  /** Handles catch modal submissions opened from encounter buttons. */
  static catchModalSubmitted = Catch.catchModalSubmitted;
  static rejectOldCard = Catch.rejectOldCard;

  /** Handles the `/leaderboard` command. */
  static leaderboard = Leaderboard.leaderboard;

  /** Handles the `/score` command. */
  static score = Score.score;

  /** Handles the `/explore` command. */
  static explore = Explore.explore;

  /** Handles the `/lightning` command. */
  static lightning = Lightning.lightning;

  /** Handles the `/reveal` command. */
  static reveal = Reveal.reveal;

  /** Handles the `/mod` command. */
  static mod = Mod.mod;

  /** Handles the `/my-data` command. */
  static myData = MyData.myData;
}

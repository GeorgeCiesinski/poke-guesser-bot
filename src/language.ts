/**
 * Loads a guild's configured localization file and exposes it with its language
 * code for command handlers and reply cards.
 */
import Database from "./data/postgres.ts";

/** The language used when a guild has none configured, and outside guilds. */
export const DEFAULT_LANGUAGE_CODE = "en_US";

/** The languages the bot can speak, by the name of their language file. */
export const LANGUAGES: Record<string, string> = {
  en_US: "English",
  de_DE: "Deutsch",
};

export default class Language {
  /**
   * Loads the localized string table selected for a guild.
   *
   * @param guildId The Discord guild id whose language setting should be used.
   * @param db The database used to read the guild language code.
   * @returns The selected language code and its string lookup object.
   */
  static async getLanguage(
    guildId: string,
    db: Database,
  ): Promise<{ code: string; obj: { [key: string]: string } }> {
    return await Language.getLanguageByCode(await db.getLanguageCode(guildId));
  }

  /**
   * Loads the localized string table for a language code.
   *
   * @param languageCode The language code matching a language JSON file.
   * @returns The language code and its string lookup object.
   */
  static async getLanguageByCode(
    languageCode: string = DEFAULT_LANGUAGE_CODE,
  ): Promise<{ code: string; obj: { [key: string]: string } }> {
    // Dynamic import keeps language JSON files out of the hot path until a guild
    // actually requests the corresponding localization.
    const language: { [key: string]: string } = (await import(
      `./languages/${languageCode}.json`,
      { with: { type: "json" } }
    )).default;
    return {
      code: languageCode,
      obj: language,
    };
  }
}

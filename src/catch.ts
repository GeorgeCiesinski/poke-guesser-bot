/**
 * Handles Pokemon catch modal submissions, validates guesses against active
 * encounters, awards score, and advances lightning rounds.
 */
import { ButtonInteraction, ModalSubmitInteraction } from "discord.js";
import {
  CardColor,
  cardMessage,
  createCard,
  ephemeralCardMessage,
} from "./card.ts";
import Database from "./data/postgres.ts";
import { isOldEncounterCard } from "./encounter.ts";
import {
  caughtEncounterEdit,
  escapedEncounterEdit,
  pokemonFile,
  pokemonImage,
} from "./encounterCard.ts";
import Language from "./language.ts";
import Lightning from "./lightning.ts";
import { findRestriction } from "./restriction.ts";
import Util from "./util.ts";

/**
 * Brings a name into the form used for comparing guesses. Phone keyboards add
 * spaces after a word and type a straight apostrophe, while PokeAPI has a
 * typographic one, as in "Farfetch’d".
 */
function normalizeName(name: string): string {
  return name
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[‘’]/g, "'")
    .toLowerCase();
}

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

/**
 * Describes for the log how a Pokemon was guessed, such as "in German" or "by
 * number". Languages can share a name, so all that match are listed.
 *
 * @param codes The PokeAPI language codes of the matching names. The Pokemon's
 * number is stored with the code "id".
 */
function describeMatch(codes: string[]): string {
  if (codes.includes("id")) return "by number";
  const names = codes.map((code) => {
    try {
      return languageNames.of(code) ?? code;
    } catch {
      // Not a valid language tag. The log must never stop a catch.
      return code;
    }
  });
  return `in ${names.join(", ")}`;
}

/** Tells a player that the Pokemon of the card they used is gone. */
function escapedMessage(lang: { obj: { [key: string]: string } }) {
  return ephemeralCardMessage(createCard(lang, {
    title: lang.obj["catch_escaped_title"],
    description: lang.obj["catch_escaped_description"],
    color: CardColor.Error,
  }));
}

export default class Catch {
  /**
   * Ends the card of a pressed catch button if it belongs to an older
   * encounter, for example because the bot couldn't edit it back then.
   *
   * @param interaction The button interaction, not yet answered.
   * @param db The database that knows the current encounter message.
   * @returns True when the card was outdated and the interaction is answered.
   */
  static async rejectOldCard(
    interaction: ButtonInteraction,
    db: Database,
  ): Promise<boolean> {
    const { message, guildId, channelId } = interaction;
    if (!(await isOldEncounterCard(message, guildId!, channelId, db))) {
      return false;
    }
    const lang = await Language.getLanguage(guildId!, db);
    await interaction.update(escapedEncounterEdit(lang, message));
    await interaction.followUp(escapedMessage(lang));
    return true;
  }

  /**
   * Processes a submitted catch guess for the encounter button that opened it.
   *
   * @param btnInteraction The button interaction that launched the catch modal.
   * @param modalInteraction The submitted modal containing the player's guess.
   * @param db The database used to read encounters, artwork, and scores.
   * @returns True when the guess was correct.
   */
  static async catchModalSubmitted(
    btnInteraction: ButtonInteraction,
    modalInteraction: ModalSubmitInteraction,
    db: Database,
  ) {
    await modalInteraction.deferUpdate(); // PokeBot is thinking
    const guess = modalInteraction.fields.getTextInputValue("guess");
    // Guesses that don't count are logged with the user, to find out why. The
    // privacy policy describes this output, so keep the two in line.
    const userId = modalInteraction.user.id;
    const logNotCounted = (reason: string) =>
      console.log(`User ${userId} guessed ${guess}, but ${reason}`);
    if (
      (modalInteraction.guild && !modalInteraction.guild.available) ||
      !modalInteraction.guild
    ) {
      logNotCounted("the server is not available");
      return;
    }
    const lang = await Language.getLanguage(modalInteraction.guild.id, db);
    const restriction = await findRestriction(
      db,
      modalInteraction.guild.id,
      btnInteraction.channelId,
      modalInteraction.user.id,
      modalInteraction.member,
      lang,
    );
    if (restriction) {
      logNotCounted("has a timeout or delay");
      await btnInteraction.followUp(
        ephemeralCardMessage(
          createCard(lang, { ...restriction, color: CardColor.Error }),
        ),
      );
      return false;
    }
    // A new encounter can start while the player is still typing.
    if (
      await isOldEncounterCard(
        btnInteraction.message,
        modalInteraction.guild.id,
        btnInteraction.channelId,
        db,
      )
    ) {
      logNotCounted("the Pokemon is gone");
      await btnInteraction.followUp(escapedMessage(lang));
      return false;
    }
    const encounter = await db.getEncounter(
      modalInteraction.guild.id,
      btnInteraction.channelId,
    );
    if (encounter.length > 0) {
      let guessed = false;
      // Each encounter stores the numeric id plus every localized species name;
      // any match that ignores case and spacing counts as a successful catch.
      for (let i = 0; i < encounter.length; i++) {
        if (
          normalizeName(encounter[i].getDataValue("name")) ===
            normalizeName(guess)
        ) {
          // Clearing the encounter doubles as a lock: when two correct
          // guesses arrive at the same time, only the request that actually
          // deleted the rows wins the catch.
          const cleared = await db.clearEncounters(
            modalInteraction.guild.id,
            btnInteraction.channelId,
          );
          if (cleared === 0) {
            logNotCounted("the Pokemon was just caught or revealed");
            await btnInteraction.followUp(
              ephemeralCardMessage(
                createCard(lang, {
                  title: lang.obj["catch_no_encounter_title"],
                  description: lang.obj["catch_no_encounter_description"],
                  color: CardColor.Error,
                }),
              ),
            );
            return false;
          }
          await db.unsetEncounterMessage(
            modalInteraction.guild.id,
            btnInteraction.channelId,
          );
          const artwork = await db.getArtwork(
            modalInteraction.guild.id,
            btnInteraction.channelId,
          );
          await db.addScore(
            modalInteraction.guild.id,
            btnInteraction.user.id,
            1,
          );
          let englishIndex = 0;
          // The success message always highlights the English name, then adds
          // the matched localized name when the player guessed another language.
          for (let j = 0; j < encounter.length; j++) {
            if (encounter[j].getDataValue("language") === "en") {
              englishIndex = j;
            }
          }
          const matchingLanguages = encounter
            .filter((row) =>
              normalizeName(row.getDataValue("name")) === normalizeName(guess)
            )
            .map((row) => row.getDataValue("language"));
          console.log(
            `${
              Util.capitalize(encounter[englishIndex].getDataValue("name"))
            } was guessed ${describeMatch(matchingLanguages)}`,
          );
          let title = "";
          if (
            encounter[i].getDataValue("name").toLowerCase() ===
              encounter[englishIndex].getDataValue("name").toLowerCase()
          ) {
            title = lang.obj["catch_caught_english_title"].replace(
              "<pokemon>",
              Util.capitalize(encounter[englishIndex].getDataValue("name")),
            );
          } else {
            title = lang.obj["catch_caught_other_language_title"]
              .replace(
                "<englishPokemon>",
                Util.capitalize(encounter[englishIndex].getDataValue("name")),
              )
              .replace(
                "<guessedPokemon>",
                Util.capitalize(encounter[i].getDataValue("name")),
              );
          }
          console.log(`catch.js-artwork: ${artwork}`);
          const description = lang.obj["catch_caught_description"].replace(
            "<guesser>",
            `<@${btnInteraction.user.id}>`,
          );
          if (artwork) {
            await btnInteraction.followUp({
              ...cardMessage(createCard(lang, {
                title,
                description,
                color: CardColor.Success,
                extend: (container) =>
                  container.addMediaGalleryComponents(pokemonImage()),
              })),
              files: [pokemonFile(artwork)],
            });
          } else {
            await btnInteraction.followUp(ephemeralCardMessage(
              createCard(lang, {
                title,
                description,
                color: CardColor.Success,
              }),
            ));
          }
          guessed = true;
          await db.unsetArtwork(
            modalInteraction.guild.id,
            btnInteraction.channelId,
          );
          // End the card first: loading the next Pokemon can take a while.
          try {
            await btnInteraction.editReply(
              caughtEncounterEdit(
                lang,
                btnInteraction.message,
                btnInteraction.user.id,
              ),
            );
          } catch (err) {
            console.warn("Could not end the caught encounter message:", err);
          }
          await Lightning.checkLightning(modalInteraction, db);
          //break;
          return true;
        }
      }
      if (!guessed) {
        console.log(`User ${userId} incorrectly guessed ${guess}`);
        await btnInteraction.followUp(
          ephemeralCardMessage(
            createCard(lang, {
              title: lang.obj["catch_guess_incorrect_title"],
              description: lang.obj["catch_guess_incorrect_description"],
              color: CardColor.Error,
            }),
          ),
        );
      }
    } else {
      logNotCounted("there is no Pokemon to guess");
      await btnInteraction.followUp(
        ephemeralCardMessage(
          createCard(lang, {
            title: lang.obj["catch_no_encounter_title"],
            description: lang.obj["catch_no_encounter_description"],
            color: CardColor.Error,
          }),
        ),
      );
    }
    return false;
  }
}

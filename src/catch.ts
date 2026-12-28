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
import { pokemonFile, pokemonImage } from "./encounterCard.ts";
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

export default class Catch {
  /**
   * Processes a submitted catch guess for the encounter button that opened it.
   *
   * @param btnInteraction The button interaction that launched the catch modal.
   * @param modalInteraction The submitted modal containing the player's guess.
   * @param db The database used to read encounters, artwork, and scores.
   * @returns True when the guess was correct and the original button should be removed.
   */
  static async catchModalSubmitted(
    btnInteraction: ButtonInteraction,
    modalInteraction: ModalSubmitInteraction,
    db: Database,
  ) {
    await modalInteraction.deferUpdate(); // PokeBot is thinking
    const guess = modalInteraction.fields.getTextInputValue("guess");
    console.log(`${modalInteraction.user.tag} guessed ${guess}`);
    if (
      (modalInteraction.guild && !modalInteraction.guild.available) ||
      !modalInteraction.guild
    ) {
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
      await btnInteraction.followUp(
        ephemeralCardMessage(
          createCard(lang, { ...restriction, color: CardColor.Error }),
        ),
      );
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
          await Lightning.checkLightning(modalInteraction, db);
          //break;
          return true;
        }
      }
      if (!guessed) {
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

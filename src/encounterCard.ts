/**
 * Builds the messages of a wild Pokemon encounter: the card with the catch
 * button and what it turns into once somebody caught the Pokemon.
 */
import {
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  Message,
  MessageFlags,
} from "discord.js";
import { cardMessage, createCard } from "./card.ts";

type Lang = { obj: { [key: string]: string } };

const IMAGE_NAME = "pokemon.png";

/** Accent color of an encounter that is over. */
const ENDED_COLOR = 0x99aab5;

/**
 * Creates the image for {@link pokemonImage}. It is uploaded instead of linked
 * because the PokeAPI URL contains the Pokemon's id, which gives it away.
 */
export function pokemonFile(url: string): AttachmentBuilder {
  return new AttachmentBuilder(url, { name: IMAGE_NAME });
}

/** Shows the attached {@link pokemonFile}. */
export function pokemonImage(): MediaGalleryBuilder {
  return new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL(`attachment://${IMAGE_NAME}`),
  );
}

/**
 * Builds the message for a new encounter, including the catch button.
 *
 * @param lang The localized strings of the guild.
 * @param spriteUrl The sprite players have to recognize.
 */
export function encounterMessage(lang: Lang, spriteUrl: string) {
  return {
    ...cardMessage(createCard(lang, {
      title: lang.obj["explore_wild_pokemon_appeared_title"],
      description: lang.obj["explore_wild_pokemon_appeared_description"],
      extend: (container) =>
        container
          .addMediaGalleryComponents(pokemonImage())
          .addActionRowComponents((row) =>
            row.setComponents(
              new ButtonBuilder()
                .setCustomId("catchBtn")
                .setLabel(lang.obj["catch_this_pokemon"])
                .setStyle(ButtonStyle.Primary),
            )
          ),
    })),
    files: [pokemonFile(spriteUrl)],
  };
}

/** Removes the catch button of an encounter message and says how it ended. */
function endedEncounterEdit(
  lang: Lang,
  message: Pick<Message, "flags">,
  description: string,
) {
  // Encounters posted before the switch to Components V2 are embeds. Their
  // button is the only component, so removing all components is enough. Doing
  // that to a card would leave an empty message, which Discord rejects.
  if (!message.flags.has(MessageFlags.IsComponentsV2)) {
    return { components: [] };
  }
  return endedCard(lang, description);
}

/** The already uploaded sprite is kept. */
function endedCard(lang: Lang, description: string) {
  return cardMessage(createCard(lang, {
    title: lang.obj["explore_wild_pokemon_appeared_title"],
    description,
    color: ENDED_COLOR,
    extend: (container) => container.addMediaGalleryComponents(pokemonImage()),
  }));
}

/**
 * Builds the edit for an encounter message whose Pokemon was caught.
 *
 * @param lang The localized strings of the guild.
 * @param message The encounter message to edit.
 * @param catcherId The Discord id of the user who caught the Pokemon.
 */
export function caughtEncounterEdit(
  lang: Lang,
  message: Pick<Message, "flags">,
  catcherId: string,
) {
  return endedEncounterEdit(
    lang,
    message,
    lang.obj["explore_pokemon_caught_by"].replace(
      "<catcher>",
      `<@${catcherId}>`,
    ),
  );
}

/**
 * Builds the edit for an encounter message whose Pokemon nobody caught.
 *
 * @param lang The localized strings of the guild.
 * @param message The encounter message to edit.
 */
export function escapedEncounterEdit(
  lang: Lang,
  message: Pick<Message, "flags">,
) {
  return endedEncounterEdit(lang, message, lang.obj["explore_pokemon_escaped"]);
}

/** The same edit for a message that is known to be a card. */
export function escapedCard(lang: Lang) {
  return endedCard(lang, lang.obj["explore_pokemon_escaped"]);
}

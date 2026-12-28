/**
 * Builds the Components V2 cards the bot replies with: a container with an
 * accent color, a heading, text and a small credits line.
 */
import {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} from "discord.js";

/** Accent colors of the cards. */
export const CardColor = {
  Brand: 0x00ae86,
  Success: 0x57f287,
  Error: 0xed4245,
} as const;

/**
 * Discord allows 4000 characters of text per Components V2 message. The body
 * gets less, to leave room for the title and the credits.
 */
const MAX_BODY_LENGTH = 3500;

export type CardOptions = {
  title: string;
  description?: string;
  color?: number;
  /** Adds further components between the description and the credits. */
  extend?: (container: ContainerBuilder) => void;
};

/**
 * Builds a card.
 *
 * @param language Localized strings used for the credits line.
 * @param options The content of the card.
 * @returns The container to send with {@link cardMessage}.
 */
export function createCard(
  language: { obj: { [key: string]: string } },
  { title, description, color = CardColor.Brand, extend }: CardOptions,
): ContainerBuilder {
  const container = new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(text(`## ${title}`));
  // Discord rejects empty text components.
  if (description?.trim()) {
    container.addTextDisplayComponents(text(truncate(description)));
  }
  extend?.(container);
  return container
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(text(`-# ${language.obj["credits_text"]}`));
}

/**
 * Wraps a card in the message options Components V2 needs. Mentions are shown
 * without pinging anyone, like in an embed.
 *
 * @param card The card to send.
 * @returns Options for replying, following up or editing a message.
 */
export function cardMessage(card: ContainerBuilder) {
  return {
    components: [card],
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] },
  };
}

/** Like {@link cardMessage}, but only visible to the invoking user. */
export function ephemeralCardMessage(card: ContainerBuilder) {
  return {
    ...cardMessage(card),
    flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] as const,
  };
}

/** Creates a markdown text component. */
export function text(content: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(content);
}

function truncate(content: string): string {
  return content.length > MAX_BODY_LENGTH
    ? content.slice(0, MAX_BODY_LENGTH - 1) + "…"
    : content;
}

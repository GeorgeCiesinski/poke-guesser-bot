/**
 * Tests the Components V2 card helpers.
 */
import { assert, assertEquals } from "@std/assert";
import { ComponentType, MessageFlags } from "discord.js";
import {
  CardColor,
  cardMessage,
  createCard,
  ephemeralCardMessage,
  text,
} from "../src/card.ts";
import { componentsFromPayload, enLanguage } from "./helpers.ts";

function texts(payload: unknown) {
  return componentsFromPayload(payload)
    .filter((c) => c.type === ComponentType.TextDisplay)
    .map((c) => c.content);
}

Deno.test("createCard orders title, description, extra content and credits", () => {
  const card = createCard(enLanguage, {
    title: "Title",
    description: "Body",
    color: CardColor.Error,
    extend: (container) => container.addTextDisplayComponents(text("Extra")),
  });

  assertEquals(card.toJSON().accent_color, CardColor.Error);
  assertEquals(texts(cardMessage(card)), [
    "## Title",
    "Body",
    "Extra",
    `-# ${enLanguage.obj.credits_text}`,
  ]);
});

Deno.test("createCard leaves out an empty description", () => {
  const card = createCard(enLanguage, { title: "Title", description: "" });
  assertEquals(texts(cardMessage(card)).length, 2);
});

Deno.test("createCard stays below Discord's text limit", () => {
  const card = createCard(enLanguage, {
    title: "Title",
    description: "x".repeat(5000),
  });
  const total = texts(cardMessage(card)).join("").length;
  assert(total <= 4000, `${total} characters`);
});

Deno.test("cardMessage enables Components V2 without pinging anyone", () => {
  const card = createCard(enLanguage, { title: "Title" });
  assertEquals(cardMessage(card).flags, MessageFlags.IsComponentsV2);
  assertEquals(cardMessage(card).allowedMentions, { parse: [] });
  assertEquals(ephemeralCardMessage(card).flags, [
    MessageFlags.IsComponentsV2,
    MessageFlags.Ephemeral,
  ]);
  assertEquals(ephemeralCardMessage(card).allowedMentions, { parse: [] });
});

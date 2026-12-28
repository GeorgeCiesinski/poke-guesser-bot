/**
 * Tests the encounter message and its edit after a catch.
 */
import { assert, assertEquals } from "@std/assert";
import { ComponentType, MessageFlags, MessageFlagsBitField } from "discord.js";
import { caughtEncounterEdit, encounterMessage } from "../src/encounterCard.ts";
import {
  componentsFromPayload,
  embedJsonFromPayload,
  enLanguage,
} from "./helpers.ts";

const SPRITE = "https://example.com/pokemon/25.png";

Deno.test("encounterMessage has the button and hides the sprite's URL", () => {
  const message = encounterMessage(enLanguage, SPRITE);
  const components = componentsFromPayload(message);

  assertEquals(
    components.filter((c) => c.type === ComponentType.Button)
      .map((c) => c.custom_id),
    ["catchBtn"],
  );
  assert(!JSON.stringify(components).includes(SPRITE));
  assertEquals(message.files[0].name, "pokemon.png");
});

Deno.test("caughtEncounterEdit names the catcher and removes the button", () => {
  const edit = caughtEncounterEdit(
    enLanguage,
    { flags: new MessageFlagsBitField(MessageFlags.IsComponentsV2).freeze() },
    "123",
  );
  const components = componentsFromPayload(edit);

  assert(!components.some((c) => c.type === ComponentType.Button));
  assert(components.some((c) => c.type === ComponentType.MediaGallery));
  assert(String(embedJsonFromPayload(edit).description).includes("<@123>"));
});

Deno.test("caughtEncounterEdit only removes the button of old embeds", () => {
  const edit = caughtEncounterEdit(
    enLanguage,
    { flags: new MessageFlagsBitField().freeze() },
    "123",
  );
  assertEquals(edit, { components: [] });
});

/**
 * Tests loading Pokemon with retries, and what happens to encounters and
 * lightning rounds when PokeAPI fails.
 */
import { assertEquals, assertMatch, assertRejects } from "@std/assert";
import {
  LOAD_RETRY,
  loadPokemon,
  PokemonUnavailableError,
} from "../src/encounter.ts";
import Explore from "../src/explore.ts";
import Catch from "../src/catch.ts";
import Lightning from "../src/lightning.ts";
import Reveal from "../src/reveal.ts";
import Util from "../src/util.ts";
import {
  cardFromPayload,
  createDb,
  createGuildMember,
  createInteraction,
  getLastCall,
  modelRow,
} from "./helpers.ts";

type Step = "ok" | "list fails" | "no names" | "no sprite";

// Replaces PokeAPI. Every attempt follows the next step; the last one repeats.
async function withPokeApi(steps: Step[], fn: () => Promise<void>) {
  const { generatePokemon, fetchNames, fetchSprite } = Util;
  const { delayMs } = LOAD_RETRY;
  let attempt = -1;
  const step = () => steps[Math.min(attempt, steps.length - 1)];
  Object.assign(Util, {
    generatePokemon: () => {
      attempt++;
      return step() === "list fails"
        ? Promise.reject(new Error("PokeAPI down"))
        : Promise.resolve({ name: "mew", url: "https://x/pokemon/151/" });
    },
    fetchNames: () =>
      Promise.resolve(
        step() === "no names"
          ? null
          : [{ languageName: "en", languageUrl: "", name: "Mew" }],
      ),
    fetchSprite: () =>
      Promise.resolve({
        front_default: step() === "no sprite" ? null : "sprite",
        other: { official_artwork: { front_default: "art" } },
      }),
  });
  const { warn, error } = console;
  console.warn = console.error = () => {};
  LOAD_RETRY.delayMs = 0;
  try {
    await fn();
  } finally {
    Object.assign(Util, { generatePokemon, fetchNames, fetchSprite });
    Object.assign(console, { warn, error });
    LOAD_RETRY.delayMs = delayMs;
  }
  return attempt + 1;
}

Deno.test("loadPokemon tries again until a Pokemon is usable", async () => {
  const attempts = await withPokeApi(
    ["list fails", "no names", "no sprite", "ok"],
    async () => {
      assertEquals(await loadPokemon(), {
        id: "151",
        names: [{ languageName: "en", languageUrl: "", name: "Mew" }],
        spriteUrl: "sprite",
        artworkUrl: "art",
      } as never);
    },
  );
  assertEquals(attempts, 4);
});

Deno.test("loadPokemon gives up after a few attempts", async () => {
  const attempts = await withPokeApi(["no names"], async () => {
    await assertRejects(() => loadPokemon(), PokemonUnavailableError);
  });
  assertEquals(attempts, LOAD_RETRY.attempts);
});

Deno.test("A failed /explore keeps the current encounter", async () => {
  const interaction = createInteraction({ member: createGuildMember() });
  // createDb has no clearEncounters, so touching the encounter would throw.
  const db = createDb({ isMod: () => Promise.resolve(true) });
  await withPokeApi(["list fails"], async () => {
    await Explore.explore(interaction as never, db as never);
  });
  const payload = getLastCall(interaction, "editReply")?.args[0];
  assertEquals(cardFromPayload(payload).title, "No Pokémon found");
});

Deno.test("A failed /lightning start leaves no round behind", async () => {
  const interaction = createInteraction({
    integers: { loops: 3 },
    member: createGuildMember(),
  });
  const calls: string[] = [];
  const db = createDb({
    isMod: () => Promise.resolve(true),
    setLightningLoops: () => Promise.resolve(calls.push("set")),
    unsetLightningLoops: () => Promise.resolve(calls.push("unset")),
  });
  await withPokeApi(["list fails"], async () => {
    await Lightning.lightning(interaction as never, db as never);
  });
  assertEquals(calls, ["set", "unset"]);
});

Deno.test("A running round ends with a message when PokeAPI fails", async () => {
  const interaction = createInteraction();
  const calls: string[] = [];
  const db = createDb({
    getLightningLoops: () => Promise.resolve(2),
    setLightningLoops: () => Promise.resolve(calls.push("set")),
    unsetLightningLoops: () => Promise.resolve(calls.push("unset")),
  });
  await withPokeApi(["list fails"], async () => {
    // Must not throw: the catch that led here is finished afterwards.
    await Lightning.checkLightning(interaction as never, db as never);
  });
  assertEquals(calls, ["unset"]);
  const payload = getLastCall(interaction, "followUp")?.args[0];
  const card = cardFromPayload(payload);
  assertEquals(card.title, "Lightning round ended");
  assertMatch(card.description, /could not be loaded/);
});

// Keeps one encounter in memory, like the database does for a channel.
function createEncounterDb(messageId: string | null, loops: number | null) {
  let names = [["25", "id"], ["Pikachu", "en"]];
  let artwork: string | null = "https://example.com/art.png";
  const db = createDb({
    isMod: () => Promise.resolve(true),
    clearEncounters: () => Promise.resolve(names.splice(0).length),
    addEncounter: (_g: string, _c: string, name: string, language: string) => {
      names = [...names, [name, language]];
      return Promise.resolve();
    },
    getArtwork: () => Promise.resolve(artwork),
    setArtwork: (_g: string, _c: string, url: string) => {
      artwork = url;
      return Promise.resolve();
    },
    unsetArtwork: () => {
      artwork = null;
      return Promise.resolve(1);
    },
    getEncounterMessage: () => Promise.resolve(messageId),
    setEncounterMessage: (_g: string, _c: string, id: string) => {
      messageId = id;
      return Promise.resolve();
    },
    unsetEncounterMessage: () => {
      messageId = null;
      return Promise.resolve();
    },
    setLastExplore: () => Promise.resolve(),
    addScore: () => Promise.resolve(),
    getLightningLoops: () => Promise.resolve(loops),
    setLightningLoops: () => Promise.resolve(),
    unsetLightningLoops: () => Promise.resolve(1),
  });
  const getEncounter = () =>
    Promise.resolve(
      names.map(([name, language]) => modelRow({ name, language })),
    );
  return { ...db, getEncounter };
}

function submit(button: unknown, db: unknown, guess: string) {
  const modal = Object.assign(createInteraction(), {
    fields: { getTextInputValue: () => guess },
    followUp: () => Promise.resolve({ id: "message-2" }),
  });
  return Catch.catchModalSubmitted(
    button as never,
    modal as never,
    db as never,
  );
}

Deno.test("/explore ends the card of the encounter it replaces", async () => {
  const db = createEncounterDb("message-1", null);
  const interaction = Object.assign(
    createInteraction({ member: createGuildMember() }),
    { editReply: () => Promise.resolve({ id: "message-2" }) },
  );
  await withPokeApi(
    ["ok"],
    () => Explore.explore(interaction as never, db as never),
  );

  const edit = getLastCall(interaction, "messages.edit");
  assertEquals(edit?.args[0], "message-1");
  assertMatch(cardFromPayload(edit?.args[1]).description, /got away/);
  assertEquals(await db.getEncounterMessage(), "message-2");
});

Deno.test("/explore works when the old card can't be edited", async () => {
  const db = createEncounterDb("deleted", null);
  const interaction = createInteraction({ member: createGuildMember() });
  interaction.channel.messages.edit = () =>
    Promise.reject(new Error("Unknown Message"));
  await withPokeApi(
    ["ok"],
    () => Explore.explore(interaction as never, db as never),
  );
  assertEquals((await db.getEncounter()).length, 2);
});

Deno.test("The button of an old card no longer opens the guess form", async () => {
  const button = createInteraction(); // On message-1
  const reject = (current: string | null) =>
    Catch.rejectOldCard(
      button as never,
      createEncounterDb(current, null) as never,
    );
  // Unknown: the encounter was posted before the bot stored its message.
  assertEquals([await reject("message-1"), await reject(null)], [false, false]);
  assertEquals(button.calls, []);

  assertEquals(await reject("message-2"), true);
  assertEquals(button.calls.map((call) => call.name), ["update", "followUp"]);
  const reply = cardFromPayload(button.calls[1].args[0]);
  assertEquals(reply.title, "This pokémon is gone!");
});

Deno.test("A guess typed on an old card does not catch the new Pokémon", async () => {
  const button = createInteraction(); // On message-1
  const db = createEncounterDb("message-2", null);
  assertEquals(await submit(button, db, "Pikachu"), false);
  assertEquals((await db.getEncounter()).length, 2);
});

Deno.test("A catch ends its card before the next Pokémon is loaded", async () => {
  const button = createInteraction();
  const db = createEncounterDb("message-1", 2);
  await withPokeApi(["ok"], async () => {
    const { generatePokemon } = Util;
    Util.generatePokemon = () => {
      const edit = getLastCall(button, "editReply")?.args[0];
      assertMatch(cardFromPayload(edit).description, /caught this pokémon/);
      return generatePokemon();
    };
    assertEquals(await submit(button, db, "Pikachu"), true);
  });
  // The next encounter must not turn the caught card into an escaped one.
  assertEquals(getLastCall(button, "messages.edit"), undefined);
  assertEquals(await db.getEncounterMessage(), "message-2");
});

Deno.test("/reveal ends the card and shows the artwork", async () => {
  const db = createEncounterDb("message-1", null);
  const interaction = createInteraction({ member: createGuildMember() });
  await Reveal.reveal(interaction as never, db as never);

  assertEquals(getLastCall(interaction, "messages.edit")?.args[0], "message-1");
  const payload = getLastCall(interaction, "editReply")?.args[0] as {
    files: { attachment: string }[];
  };
  assertEquals(payload.files[0].attachment, "https://example.com/art.png");
  assertEquals(await db.getEncounter(), []);
  assertEquals(await db.getArtwork(), null);
});

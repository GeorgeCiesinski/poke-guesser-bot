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
import Lightning from "../src/lightning.ts";
import Util from "../src/util.ts";
import {
  cardFromPayload,
  createDb,
  createGuildMember,
  createInteraction,
  getLastCall,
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

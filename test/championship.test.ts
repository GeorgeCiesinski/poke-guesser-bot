/**
 * Tests `/mod championship new`: the public announcement, the order in which
 * scores are posted and deleted, and what happens when posting fails.
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import Championship from "../src/championship.ts";
import {
  componentsFromPayload,
  createDb,
  createGuildMember,
  createInteraction,
  modelRow,
} from "./helpers.ts";

const textOf = (payload: unknown) =>
  componentsFromPayload(payload).map((c) => c.content ?? "").join("\n");

async function run(scores: [userId: string, score: number][], fail = false) {
  const members = Object.fromEntries(
    scores.map(([id]) => [id, createGuildMember({ id })]),
  );
  const interaction = createInteraction({ subcommand: "new", members });
  if (fail) {
    interaction.followUp = () => Promise.reject(new Error("cannot post"));
  }
  const { calls } = interaction;
  const db = createDb({
    getScores: () =>
      Promise.resolve(
        scores.map(([userId, score]) => modelRow({ userId, score })),
      ),
    getUsernameMode: () => Promise.resolve(null),
    resetScores: (guildId: string) => {
      calls.push({ name: "resetScores", args: [guildId] });
      return Promise.resolve(scores.length);
    },
  });
  await Championship.championship(interaction as never, db as never);
  return calls;
}

Deno.test("Championship posts champion and leaderboard, then clears scores", async () => {
  const calls = await run([["ash", 9], ["gary", 4]]);

  assertEquals(calls.map((call) => call.name), [
    "editReply",
    "followUp",
    "resetScores",
    "editReply",
  ]);
  const announcement = calls[1].args[0] as { flags: number };
  assertEquals(announcement.flags & 64, 0); // not MessageFlags.Ephemeral
  const text = textOf(announcement);
  assertMatch(text, /<@ash>.* 9 pokémon/);
  assert(!text.includes("<@gary>"));
  assertMatch(text, /2\. gary/);
  assertEquals(calls[2].args, ["guild-1"]);
  assertMatch(textOf(calls[3].args[0]), /renewed/);
});

Deno.test("Championship names every champion on a tie", async () => {
  const calls = await run([["ash", 9], ["gary", 9], ["misty", 1]]);
  assertMatch(textOf(calls[1].args[0]), /<@ash>, <@gary> /);
});

Deno.test("Championship keeps the scores when the announcement fails", async () => {
  const calls = await run([["ash", 9]], true);
  assert(!calls.some((call) => call.name === "resetScores"));
  assertMatch(textOf(calls.at(-1)?.args[0]), /failed due to: .*cannot post/);
});

Deno.test("Championship does nothing without scores", async () => {
  const calls = await run([]);
  assertEquals(calls.map((call) => call.name), ["editReply"]);
  assertMatch(textOf(calls[0].args[0]), /Nobody has any points/);
});

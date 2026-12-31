/**
 * Tests `/mod championship new`: the public announcement, the order in which
 * scores are posted and deleted, and what happens when posting fails.
 */
import { ComponentType } from "discord.js";
import { assert, assertEquals, assertMatch } from "@std/assert";
import Championship, {
  CHAMPIONSHIP_CANCEL_ID,
  CHAMPIONSHIP_CONFIRM_ID,
} from "../src/championship.ts";
import {
  componentsFromPayload,
  createDb,
  createGuildMember,
  createInteraction,
  modelRow,
} from "./helpers.ts";

const textOf = (payload: unknown) =>
  componentsFromPayload(payload).map((c) => c.content ?? "").join("\n");

const buttonsOf = (payload: unknown) =>
  componentsFromPayload(payload)
    .filter((c) => c.type === ComponentType.Button)
    .map((c) => c.custom_id);

// Runs the command. `button` is the custom id of the clicked confirmation
// button, or null when nobody clicks in time.
async function run(
  scores: [userId: string, score: number][],
  {
    fail = false,
    button = CHAMPIONSHIP_CONFIRM_ID as string | null,
    endedMeanwhile = false,
    style = "components",
  } = {},
) {
  const members = Object.fromEntries(
    scores.map(([id]) => [id, createGuildMember({ id })]),
  );
  const interaction = createInteraction({ subcommand: "new", members });
  if (fail) {
    interaction.followUp = () => Promise.reject(new Error("cannot post"));
  }
  const { calls } = interaction;
  interaction.editReply = (...args: unknown[]) => {
    calls.push({ name: "editReply", args });
    return Promise.resolve({
      awaitMessageComponent: (
        { filter }: { filter: (i: unknown) => boolean },
      ) => {
        assertEquals(filter({ user: { id: "someone-else" } }), false);
        assertEquals(filter({ user: interaction.user }), true);
        if (button === null) {
          return Promise.reject(
            Object.assign(new Error("time"), {
              code: "InteractionCollectorError",
            }),
          );
        }
        return Promise.resolve({
          customId: button,
          update: (...args: unknown[]) => {
            calls.push({ name: "update", args });
            return Promise.resolve();
          },
        });
      },
    });
  };
  const db = createDb({
    getScores: () =>
      Promise.resolve(
        endedMeanwhile && calls.length > 0
          ? []
          : scores.map(([userId, score]) => modelRow({ userId, score })),
      ),
    getUsernameMode: () => Promise.resolve(null),
    getLeaderboardStyle: () => Promise.resolve(style),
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
    "update",
    "followUp",
    "resetScores",
    "editReply",
  ]);
  assertEquals(buttonsOf(calls[0].args[0]), [
    CHAMPIONSHIP_CONFIRM_ID,
    CHAMPIONSHIP_CANCEL_ID,
  ]);
  assertEquals(buttonsOf(calls[1].args[0]), []);
  const announcement = calls[2].args[0] as { flags: number };
  assertEquals(announcement.flags & 64, 0); // not MessageFlags.Ephemeral
  const text = textOf(announcement);
  assertMatch(text, /<@ash>.* 9 pokémon/);
  assert(!text.includes("<@gary>"));
  assertMatch(text, /2\. gary/);
  assertEquals(calls[3].args, ["guild-1"]);
  assertMatch(textOf(calls[4].args[0]), /renewed/);
});

Deno.test("Championship attaches the leaderboard image", async () => {
  const { fetch } = globalThis;
  globalThis.fetch = () => Promise.reject(new Error("offline"));
  try {
    const calls = await run([["ash", 9], ["gary", 4]], { style: "image" });
    const announcement = calls[2].args[0] as { files: { name: string }[] };
    assertEquals(announcement.files.map(({ name }) => name), [
      "leaderboard.png",
    ]);
    assertMatch(textOf(announcement), /<@ash>.* 9 pokémon/);
    assert(calls.some((call) => call.name === "resetScores"));
  } finally {
    globalThis.fetch = fetch;
  }
});

Deno.test("Championship names every champion on a tie", async () => {
  const calls = await run([["ash", 9], ["gary", 9], ["misty", 1]]);
  assertMatch(textOf(calls[2].args[0]), /<@ash>, <@gary> /);
});

Deno.test("Championship keeps the scores when the announcement fails", async () => {
  const calls = await run([["ash", 9]], { fail: true });
  assert(!calls.some((call) => call.name === "resetScores"));
  assertMatch(textOf(calls.at(-1)?.args[0]), /failed due to: .*cannot post/);
});

Deno.test("Championship does nothing without scores", async () => {
  const calls = await run([]);
  assertEquals(calls.map((call) => call.name), ["editReply"]);
  assertMatch(textOf(calls[0].args[0]), /Nobody has any points/);
});

Deno.test("Championship keeps the scores when the mod cancels", async () => {
  const calls = await run([["ash", 9]], { button: CHAMPIONSHIP_CANCEL_ID });
  assertEquals(calls.map((call) => call.name), ["editReply", "update"]);
  assertEquals(buttonsOf(calls[1].args[0]), []);
  assertMatch(textOf(calls[1].args[0]), /Nothing was posted or deleted/);
});

Deno.test("Championship keeps the scores when nobody confirms", async () => {
  const calls = await run([["ash", 9]], { button: null });
  assertEquals(calls.map((call) => call.name), ["editReply", "editReply"]);
  assertEquals(buttonsOf(calls[1].args[0]), []);
  assertMatch(textOf(calls[1].args[0]), /did not confirm/);
});

Deno.test("Championship posts nothing when another mod ended it meanwhile", async () => {
  const calls = await run([["ash", 9]], { endedMeanwhile: true });
  assertEquals(calls.map((call) => call.name), [
    "editReply",
    "update",
    "editReply",
  ]);
  assertMatch(textOf(calls[2].args[0]), /Nobody has any points/);
});

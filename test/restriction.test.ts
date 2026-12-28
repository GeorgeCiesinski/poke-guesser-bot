/**
 * Tests `/mod delay`, `/mod timeout` and their effect on guesses.
 */
import { assertEquals, assertMatch } from "@std/assert";
import Catch from "../src/catch.ts";
import Delay from "../src/delay.ts";
import {
  discordTimeoutEnd,
  findRestriction,
  readDuration,
} from "../src/restriction.ts";
import Timeout from "../src/timeout.ts";
import {
  componentsFromPayload,
  createDb,
  createInteraction,
  enLanguage,
  getLastCall,
} from "./helpers.ts";

const USER = { id: "123456789012345678", tag: "target#0" };

const textOf = (payload: unknown) =>
  componentsFromPayload(payload).map((c) => c.content ?? "").join("\n");

const duration = (integers: Record<string, number>) =>
  readDuration(createInteraction({ integers }) as never);

Deno.test("readDuration adds up the units and checks the range", () => {
  assertEquals(
    duration({ days: 1, hours: 2, minutes: 3, seconds: 4 }),
    93784,
  );
  assertEquals(duration({ seconds: 1 }), 1);
  assertEquals(duration({ days: 365 }), 31536000);
  assertEquals(duration({}), null);
  assertEquals(duration({ days: 365, seconds: 1 }), null);
  assertEquals(duration({ hours: 1, minutes: -5 }), null);
});

async function run(
  command: typeof Delay.delay | typeof Timeout.timeout,
  subcommand: string,
  db: Record<string, unknown>,
  integers: Record<string, number> = {},
) {
  const interaction = createInteraction({
    subcommand,
    users: { user: USER },
    integers,
  });
  await command(interaction as never, createDb(db) as never);
  return textOf(getLastCall(interaction, "editReply")?.args[0]);
}

Deno.test("Delay stores, shows and removes the delay", async () => {
  const stored: unknown[] = [];
  const db = {
    setDelay: (...args: unknown[]) => Promise.resolve(stored.push(args)),
  };
  const set = await run(Delay.delay, "set", db, { minutes: 90 });
  assertEquals(stored, [["guild-1", USER.id, 5400]]);
  assertMatch(set, /Delay Set.*\n.*0 days 1 hours 30 minutes 0 seconds/);

  assertMatch(await run(Delay.delay, "set", db), /between 1 second/);
  assertEquals(stored.length, 1);

  const show = (seconds: number | null) =>
    run(Delay.delay, "show", { getDelay: () => Promise.resolve(seconds) });
  assertMatch(await show(5), /has to wait 0 days 0 hours 0 minutes 5 seconds/);
  assertMatch(await show(null), /has no delay/);

  const unset = (removed: boolean) =>
    run(Delay.delay, "unset", { unsetDelay: () => Promise.resolve(removed) });
  assertMatch(await unset(true), /successfully unset/);
  assertMatch(await unset(false), /has no delay/);
});

Deno.test("Timeout stores, shows and removes the timeout", async () => {
  const stored: unknown[][] = [];
  const db = {
    setTimeout: (...args: unknown[]) => Promise.resolve(stored.push(args)),
  };
  const before = Date.now();
  const set = await run(Timeout.timeout, "set", db, { hours: 1 });
  const until = Number(stored[0][2]);
  assertEquals(stored[0].slice(0, 2), ["guild-1", USER.id]);
  assertEquals(until >= before + 3600_000, true);
  assertEquals(until <= Date.now() + 3600_000, true);
  assertMatch(set, new RegExp(`<t:${Math.ceil(until / 1000)}:f>`));

  assertMatch(await run(Timeout.timeout, "set", db), /between 1 second/);
  assertEquals(stored.length, 1);

  const show = (end: number | null) =>
    run(Timeout.timeout, "show", { getTimeout: () => Promise.resolve(end) });
  assertMatch(await show(2000), /in timeout until <t:2:f>/);
  assertMatch(await show(null), /not in timeout/);

  const unset = (removed: boolean) =>
    run(Timeout.timeout, "unset", {
      unsetTimeout: () => Promise.resolve(removed),
    });
  assertMatch(await unset(true), /successfully unset/);
  assertMatch(await unset(false), /not in timeout/);
});

const restriction = (
  timeoutUntil: number | null,
  delay: number | null,
  lastExplore: number | string | null,
  member: unknown = null,
) =>
  findRestriction(
    {
      getTimeout: () => Promise.resolve(timeoutUntil),
      getDelay: () => Promise.resolve(delay),
      getLastExplore: () => Promise.resolve(lastExplore as number | null),
    },
    "guild-1",
    "channel-1",
    USER.id,
    member as never,
    enLanguage,
  );

Deno.test("findRestriction applies timeouts and running delays", async () => {
  const now = Date.now();
  assertEquals(await restriction(null, null, now), null);
  assertEquals(
    (await restriction(now + 60_000, null, null))?.title,
    enLanguage.obj.catch_timeout_title,
  );
  assertEquals(
    (await restriction(null, 60, now - 10_000))?.title,
    enLanguage.obj.catch_delay_title,
  );
  // PostgreSQL returns the timestamp as a string.
  assertEquals(
    (await restriction(null, 60, String(now - 10_000)))?.title,
    enLanguage.obj.catch_delay_title,
  );
  assertEquals(await restriction(null, 60, now - 61_000), null);
  assertEquals(await restriction(null, 60, null), null);
});

Deno.test("A restricted player's correct guess does not count", async () => {
  const button = createInteraction({ user: USER });
  const modal = Object.assign(createInteraction({ user: USER }), {
    fields: { getTextInputValue: () => "Pikachu" },
  });
  // The encounter must not even be read: createDb has no getEncounter.
  const db = createDb({
    getTimeout: () => Promise.resolve(Date.now() + 60_000),
  });

  const caught = await Catch.catchModalSubmitted(
    button as never,
    modal as never,
    db as never,
  );

  assertEquals(caught, false);
  assertMatch(
    textOf(getLastCall(button, "followUp")?.args[0]),
    /You are in timeout/,
  );
});

Deno.test("discordTimeoutEnd reads cached and raw members", () => {
  const until = Date.now() + 60_000;
  const cached = (end: number | null) =>
    discordTimeoutEnd({ communicationDisabledUntilTimestamp: end } as never);
  const raw = (end: string | null) =>
    discordTimeoutEnd({ communication_disabled_until: end } as never);

  assertEquals(cached(until), until);
  assertEquals(cached(Date.now() - 1), null);
  assertEquals(cached(null), null);
  assertEquals(raw(new Date(until).toISOString()), until);
  assertEquals(raw(new Date(0).toISOString()), null);
  assertEquals(raw(null), null);
  assertEquals(discordTimeoutEnd({} as never), null);
  assertEquals(discordTimeoutEnd(null), null);
});

Deno.test("findRestriction uses the later of bot and Discord timeout", async () => {
  const soon = Date.now() + 60_000;
  const later = soon + 60_000;
  const describe = async (bot: number | null, discord: number) =>
    (await restriction(bot, null, null, {
      communicationDisabledUntilTimestamp: discord,
    }))?.description ?? "";
  const shown = `<t:${Math.ceil(later / 1000)}:R>`;

  assertEquals((await describe(null, later)).includes(shown), true);
  assertEquals((await describe(soon, later)).includes(shown), true);
  assertEquals((await describe(later, soon)).includes(shown), true);
});

Deno.test("A guess during a Discord timeout does not count", async () => {
  const button = createInteraction({ user: USER });
  const modal = Object.assign(
    createInteraction({
      user: USER,
      member: { communicationDisabledUntilTimestamp: Date.now() + 60_000 },
    }),
    { fields: { getTextInputValue: () => "Pikachu" } },
  );

  // createDb has no getEncounter, so reading the encounter would throw.
  const caught = await Catch.catchModalSubmitted(
    button as never,
    modal as never,
    createDb() as never,
  );

  assertEquals(caught, false);
  assertMatch(
    textOf(getLastCall(button, "followUp")?.args[0]),
    /You are in timeout/,
  );
});

Deno.test("Timeout show includes the Discord timeout", async () => {
  const show = async (bot: number | null) => {
    const interaction = createInteraction({
      subcommand: "show",
      users: { user: USER },
      optionMembers: {
        user: { communicationDisabledUntilTimestamp: Date.now() + 60_000 },
      },
    });
    const db = createDb({ getTimeout: () => Promise.resolve(bot) });
    await Timeout.timeout(interaction as never, db as never);
    return textOf(getLastCall(interaction, "editReply")?.args[0]);
  };

  const both = await show(2000);
  assertMatch(both, /is in timeout until <t:2:f>/);
  assertMatch(both, /in a Discord timeout until/);

  const onlyDiscord = await show(null);
  assertMatch(onlyDiscord, /in a Discord timeout until/);
  assertEquals(onlyDiscord.includes("not in timeout"), false);
});

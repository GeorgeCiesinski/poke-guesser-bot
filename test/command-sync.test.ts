/**
 * Tests the startup sync of slash commands: when Discord's copy counts as
 * unchanged, and that a failed sync is logged instead of thrown.
 */
import { assert, assertEquals } from "@std/assert";
import type {
  REST,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";
import Commands from "../src/commands.ts";
import { commandsMatch, syncCommands } from "../src/commandSync.ts";

type CommandJson = RESTPostAPIChatInputApplicationCommandsJSONBody;

/** The bot's command registry as it is sent to Discord. */
const desired = (): CommandJson[] =>
  Commands.getRegisterArray().map((command) => command.toJSON());

/** A deep copy of the registry as plain JSON, to change one detail in. */
const copy = (): CommandJson[] => JSON.parse(JSON.stringify(desired()));

const byName = (commands: CommandJson[], name: string) =>
  commands.find((command) => command.name === name)!;

/**
 * What Discord returns after a value was stored, as seen on the real API:
 * strings trimmed, `options: []` and `required: false` left out.
 */
function storedValue(value: unknown): unknown {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(storedValue);
  if (value === null || typeof value !== "object") return value;
  const stored: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (field === undefined) continue;
    if (key === "options" && Array.isArray(field) && field.length === 0) {
      continue;
    }
    if (key === "required" && field === false) continue;
    stored[key] = storedValue(field);
  }
  return stored;
}

/**
 * The commands as Discord's API returns them after registering `commands`
 * (fetched with localizations), including the fields Discord adds.
 */
function registeredAs(commands: CommandJson[]) {
  return commands.map((command, index) => ({
    ...(storedValue(command) as object),
    id: String(1000 + index),
    application_id: "app-1",
    version: String(2000 + index),
    nsfw: false,
    dm_permission: (command.contexts ?? []).includes(1),
    default_member_permissions: command.default_member_permissions ?? null,
    integration_types: command.integration_types ?? [0],
    contexts: command.contexts ?? null,
  }));
}

Deno.test("commandsMatch: the registry matches what Discord stores for it", () => {
  assert(commandsMatch(registeredAs(desired()), desired()));
});

Deno.test("commandsMatch: the order of the commands does not matter", () => {
  assert(commandsMatch(registeredAs(desired()).reverse(), desired()));
});

Deno.test("commandsMatch: trailing spaces Discord trims do not count", () => {
  const padded = copy();
  byName(padded, "help").description += " ";
  assert(commandsMatch(registeredAs(desired()), padded));
});

Deno.test("Every command is a guild install, as Discord assumes when unset", () => {
  for (const command of desired()) {
    assertEquals(command.integration_types, [0], command.name);
  }
});

const CHANGES: [string, (commands: CommandJson[]) => CommandJson[]][] = [
  ["a new command", (c) => [...c, { ...c[0], name: "brand-new" }]],
  ["a removed command", (c) => c.slice(1)],
  ["a renamed command", (c) => {
    c[0].name = "renamed";
    return c;
  }],
  ["a changed description", (c) => {
    c[0].description = "Something else";
    return c;
  }],
  ["a changed German name", (c) => {
    byName(c, "help").name_localizations = { de: "anders" };
    return c;
  }],
  ["a changed context", (c) => {
    byName(c, "my-data").contexts = [0];
    return c;
  }],
  ["changed default permissions", (c) => {
    byName(c, "settings").default_member_permissions = null;
    return c;
  }],
  ["swapped subcommands", (c) => {
    byName(c, "my-data").options!.reverse();
    return c;
  }],
  ["an option that became required", (c) => {
    const json = JSON.stringify(c);
    assert(
      json.includes('"required":false'),
      "registry has an optional option",
    );
    return JSON.parse(json.replace('"required":false', '"required":true'));
  }],
];

for (const [name, change] of CHANGES) {
  Deno.test(`commandsMatch: notices ${name}`, () => {
    assertEquals(
      commandsMatch(registeredAs(desired()), change(copy())),
      false,
    );
  });
}

/** A fake REST client that serves `registered` and records writes. */
function fakeRest(options: {
  registered?: object[];
  getError?: Error;
  putError?: Error;
}) {
  const gets: { route: string; query?: string }[] = [];
  const writes: { route: string; body: unknown }[] = [];
  const rest = {
    get: (route: string, request?: { query?: URLSearchParams }) => {
      gets.push({ route, query: request?.query?.toString() });
      return options.getError
        ? Promise.reject(options.getError)
        : Promise.resolve(options.registered ?? []);
    },
    put: (route: string, request: { body: unknown }) => {
      writes.push({ route, body: request.body });
      return options.putError
        ? Promise.reject(options.putError)
        : Promise.resolve([]);
    },
  } as unknown as Pick<REST, "get" | "put">;
  return { rest, gets, writes };
}

/** Runs `fn` with console.log silenced and console.error captured. */
async function captureConsole<T>(fn: () => Promise<T>) {
  const errors: unknown[][] = [];
  const { log, error } = console;
  console.log = () => {};
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    return { result: await fn(), errors };
  } finally {
    console.log = log;
    console.error = error;
  }
}

Deno.test("syncCommands writes nothing when Discord is up to date", async () => {
  const { rest, gets, writes } = fakeRest({
    registered: registeredAs(desired()),
  });

  const { result, errors } = await captureConsole(() =>
    syncCommands(rest, "app-1")
  );

  assertEquals(result, "unchanged");
  assertEquals(writes, []);
  assertEquals(errors, []);
  assertEquals(gets, [{
    route: "/applications/app-1/commands",
    query: "with_localizations=true",
  }]);
});

Deno.test("syncCommands registers everything on the first start", async () => {
  const { rest, writes } = fakeRest({});

  const { result } = await captureConsole(() => syncCommands(rest, "app-1"));

  assertEquals(result, "updated");
  assertEquals(writes, [{
    route: "/applications/app-1/commands",
    body: desired(),
  }]);
});

Deno.test("syncCommands overwrites the whole list when something changed", async () => {
  const old = copy();
  byName(old, "help").description = "An older description";
  const { rest, writes } = fakeRest({
    registered: registeredAs([...old, { ...old[0], name: "removed-command" }]),
  });

  const { result } = await captureConsole(() => syncCommands(rest, "app-1"));

  assertEquals(result, "updated");
  assertEquals(writes.map((write) => write.body), [desired()]);
});

for (
  const [name, options] of [
    ["fetching the commands fails", { getError: new Error("offline") }],
    [
      "Discord's daily create limit is reached",
      {
        putError: Object.assign(
          new Error(
            "Max number of daily application command creates has been reached (200)",
          ),
          { code: 30034 },
        ),
      },
    ],
  ] as const
) {
  Deno.test(`syncCommands logs and keeps running when ${name}`, async () => {
    const { rest } = fakeRest(options);

    const { result, errors } = await captureConsole(() =>
      syncCommands(rest, "app-1")
    );

    assertEquals(result, "failed");
    assertEquals(errors.length, 1);
    assert(String(errors[0][0]).includes("Could not sync slash commands"));
  });
}

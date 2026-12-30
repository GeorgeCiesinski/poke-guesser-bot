/**
 * Verifies that the command facade exposes the complete slash-command registry
 * and the most important command shape contracts.
 */
import { assert, assertEquals } from "@std/assert";
import { InteractionContextType, PermissionFlagsBits } from "discord.js";
import Commands from "../src/commands.ts";
import deLocalizations from "../src/languages/slash-commands/de.json" with {
  type: "json",
};

const EXPECTED_COMMANDS = [
  "explore",
  "help",
  "leaderboard",
  "lightning",
  "mod",
  "my-data",
  "reveal",
  "score",
  "settings",
];

type CommandJson = {
  name: string;
  contexts?: number[] | null;
  default_member_permissions?: string | null;
  name_localizations?: Record<string, string>;
  options?: CommandOptionJson[];
};

type CommandOptionJson = {
  name: string;
  description?: string;
  required?: boolean;
  min_value?: number;
  name_localizations?: Record<string, string>;
  description_localizations?: Record<string, string>;
  choices?: { name: string; value: string | number }[];
  options?: CommandOptionJson[];
};

function registryJson(): CommandJson[] {
  // Discord.js builders expose the stable command contract through JSON, which
  // is safer to assert than private builder internals.
  return Commands.getRegisterArray().map((command) =>
    command.toJSON() as CommandJson
  );
}

// Finds a registered top-level slash command by name and fails the test with a
// readable message if the command is missing.
function commandByName(commands: CommandJson[], name: string) {
  const command = commands.find((entry) => entry.name === name);
  assert(command, `Expected command ${name} to be registered`);
  return command;
}

// Finds a subcommand, option, or subcommand group by name under a command node
// and fails the test immediately if the expected option is missing.
function optionByName(parent: { options?: CommandOptionJson[] }, name: string) {
  const option = parent.options?.find((entry) => entry.name === name);
  assert(option, `Expected option ${name} to exist`);
  return option;
}

Deno.test("Commands.getRegisterArray registers all slash commands", () => {
  const commands = Commands.getRegisterArray();

  assertEquals(commands.length, EXPECTED_COMMANDS.length);

  const names = commands.map((command) => command.name).sort();
  assertEquals(names, [...EXPECTED_COMMANDS].sort());
});

Deno.test("Commands.getRegisterArray includes German command localizations", () => {
  const commands = registryJson();

  for (const commandName of EXPECTED_COMMANDS) {
    const command = commandByName(commands, commandName);
    assert(command.name_localizations?.de);
  }
});

Deno.test("Commands.getRegisterArray limits every command but /my-data to servers", () => {
  for (const command of registryJson()) {
    // /my-data also works in DMs; its own test checks that.
    if (command.name === "my-data") continue;
    assertEquals(
      command.contexts,
      [InteractionContextType.Guild],
      `${command.name} should only be usable in servers`,
    );
  }
});

Deno.test("Only /settings is restricted to administrators by default", () => {
  for (const command of registryJson()) {
    if (command.name === "settings") {
      assertEquals(
        command.default_member_permissions,
        PermissionFlagsBits.Administrator.toString(),
      );
    } else {
      assertEquals(
        command.default_member_permissions ?? undefined,
        undefined,
        `${command.name} should be visible to every member by default`,
      );
    }
  }
});

Deno.test("Help command registers required type choices", () => {
  const help = commandByName(registryJson(), "help");
  const typeOption = optionByName(help, "type");

  assertEquals(typeOption.required, true);
  assertEquals(
    typeOption.choices?.map((choice) => choice.value).sort(),
    ["admin", "mod", "player"],
  );
});

Deno.test("Score command registers show user option", () => {
  const score = commandByName(registryJson(), "score");
  const show = optionByName(score, "show");
  const user = optionByName(show, "user");

  assertEquals(user.required ?? false, false);
  assertEquals(show.name_localizations?.de, deLocalizations.score_show_name);
});

Deno.test("Mod command registers score action choices and grouped subcommands", () => {
  const mod = commandByName(registryJson(), "mod");
  const score = optionByName(mod, "score");
  const user = optionByName(score, "user");
  const action = optionByName(score, "action");
  const amount = optionByName(score, "amount");

  assertEquals(user.required, true);
  assertEquals(action.required, true);
  assertEquals(amount.required, true);
  assertEquals(
    action.choices?.map((choice) => choice.value).sort(),
    ["add", "remove", "set"],
  );

  for (const groupName of ["delay", "timeout", "championship"]) {
    assert(optionByName(mod, groupName));
  }
});

Deno.test("Settings command registers admin setting groups and root subcommands", () => {
  const settings = commandByName(registryJson(), "settings");

  for (
    const groupName of [
      "mods",
      "channels",
      "language",
      "username",
      "leaderboard",
    ]
  ) {
    const group = optionByName(settings, groupName);
    assert(group.name_localizations?.de);
  }

  assert(optionByName(settings, "show"));
  assert(optionByName(settings, "reset"));
  assert(optionByName(settings, "help"));
});

Deno.test("Delay command uses German seconds description localization", () => {
  const mod = commandByName(registryJson(), "mod");
  const delay = optionByName(mod, "delay");
  const set = optionByName(delay, "set");
  const seconds = optionByName(set, "seconds");

  assertEquals(
    seconds.description_localizations?.de,
    deLocalizations.delay_set_seconds_description,
  );
});

Deno.test("Lightning command registers required positive loop count", () => {
  const lightning = commandByName(registryJson(), "lightning");
  const start = optionByName(lightning, "start");
  const loops = optionByName(start, "loops");

  assertEquals(loops.required, true);
  assertEquals(loops.min_value, 1);
  assertEquals(
    start.name_localizations?.de,
    deLocalizations.lightning_start_name,
  );
});

Deno.test("My-data command registers download and delete, also for DMs", () => {
  const myData = commandByName(registryJson(), "my-data");

  assert(optionByName(myData, "download"));
  const remove = optionByName(myData, "delete");
  assertEquals(
    remove.name_localizations?.de,
    deLocalizations.my_data_delete_name,
  );
  // 0 = guild, 1 = bot DM
  assertEquals(myData.contexts?.sort(), [0, 1]);
});

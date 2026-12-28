/**
 * Compares the help texts with the registered slash commands, so that they
 * can't drift apart.
 */
import { assert, assertEquals } from "@std/assert";
import Commands from "../src/commands.ts";
import { HELP_TOPICS, helpMessage, type HelpTopic } from "../src/help.ts";
import { ALL_SETTINGS_HELP, SETTINGS_HELP_TOPICS } from "../src/settings.ts";
import deDE from "../src/languages/de_DE.json" with { type: "json" };
import enUS from "../src/languages/en_US.json" with { type: "json" };
import { componentsFromPayload } from "./helpers.ts";

type Option = {
  name: string;
  type: number;
  required?: boolean;
  options?: Option[];
};

// Discord's option types for subcommands (1) and subcommand groups (2).
const isSubcommand = (option: Option) => option.type <= 2;

// Lists the full names of all commands with their parameters, written as "<>"
// when required and "[]" when optional.
function registeredCommands(): Map<string, string> {
  const commands = new Map<string, string>();
  const visit = (path: string, options: Option[] = []) => {
    const subcommands = options.filter(isSubcommand);
    if (subcommands.length === 0) {
      commands.set(
        path,
        options.map((option) => option.required ? "<>" : "[]").join(" "),
      );
    }
    for (const sub of subcommands) visit(`${path} ${sub.name}`, sub.options);
  };
  for (const command of Commands.getRegisterArray()) {
    const json = command.toJSON() as unknown as Option;
    visit(`/${json.name}`, json.options);
  }
  return commands;
}

// Splits "/score show [user]" into the command and its parameters.
function parseUsage(usage: string): [command: string, parameters: string] {
  const start = usage.search(/ [<[]/);
  if (start < 0) return [usage, ""];
  return [
    usage.slice(0, start),
    usage.slice(start + 1).replace(/<[^>]*>/g, "<>").replace(
      /\[[^\]]*\]/g,
      "[]",
    ),
  ];
}

const usages = (topics: (HelpTopic | undefined)[]) =>
  topics.flatMap((topic) =>
    topic!.groups.flatMap(({ commands }) => commands.map(([usage]) => usage))
  );

const helpTopics = Object.values(HELP_TOPICS);
const settingsTopics = [
  ...Object.values(SETTINGS_HELP_TOPICS),
  ALL_SETTINGS_HELP,
];

Deno.test("Help only lists registered commands with their parameters", () => {
  const registered = registeredCommands();
  for (const usage of usages([...helpTopics, ...settingsTopics])) {
    const [command, parameters] = parseUsage(usage);
    assertEquals(registered.get(command), parameters, usage);
  }
});

Deno.test("Help lists every registered command", () => {
  const listed = new Set(usages(helpTopics).map((u) => parseUsage(u)[0]));
  const missing = [...registeredCommands().keys()]
    .filter((command) => command !== "/help" && !listed.has(command));
  assertEquals(missing, []);
});

Deno.test("Help texts exist and fit into a message in every language", () => {
  for (const obj of [enUS, deDE] as { [key: string]: string }[]) {
    for (const topic of [...helpTopics, ...settingsTopics]) {
      const content = componentsFromPayload(helpMessage({ obj }, topic!))
        .map((c) => c.content ?? "").join("");
      assert(!content.includes("undefined"), content);
      assert(content.length <= 4000, `${topic!.title}: ${content.length}`);
    }
  }
});

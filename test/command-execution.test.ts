/**
 * Tests command-handler behavior with fake Discord interactions and mocked
 * database methods, asserting replies, routing, and state-changing calls.
 */
import { assertEquals, assertMatch } from "@std/assert";
import {
  type ChatInputCommandInteraction,
  PermissionsBitField,
} from "discord.js";
import { CardColor } from "../src/card.ts";
import Championship from "../src/championship.ts";
import type Database from "../src/data/postgres.ts";
import Delay from "../src/delay.ts";
import Help from "../src/help.ts";
import Leaderboard from "../src/leaderboard.ts";
import Mod from "../src/mod.ts";
import Score from "../src/score.ts";
import Settings from "../src/settings.ts";
import Timeout from "../src/timeout.ts";
import {
  cardFromPayload,
  componentsFromPayload,
  createDb,
  createGuildMember,
  createInteraction,
  getLastCall,
  modelRow,
} from "./helpers.ts";

// Casts the local interaction test double to the Discord command interaction
// type expected by command handlers.
const asChatInput = (interaction: ReturnType<typeof createInteraction>) =>
  interaction as unknown as ChatInputCommandInteraction;

// Casts the local database test double to the Database type expected by command
// handlers.
const asDb = (db: ReturnType<typeof createDb>) => db as unknown as Database;

Deno.test("Mod.mod denies non-moderators", async () => {
  const interaction = createInteraction({
    commandName: "mod",
    subcommand: "score",
    strings: { action: "add" },
    member: createGuildMember(),
  });
  const db = createDb({ isMod: () => Promise.resolve(false) });

  await Mod.mod(asChatInput(interaction), asDb(db));

  const payload = getLastCall(interaction, "editReply")?.args[0];
  const card = cardFromPayload(payload);
  assertMatch(String(card.title), /mod|permission|denied/i);
  assertEquals(componentsFromPayload(payload)[0].accent_color, CardColor.Error);
});

Deno.test("Mod.mod adds score for authorized moderators", async () => {
  const target = {
    id: "123456789012345678",
    username: "target",
    tag: "target#0",
  };
  const interaction = createInteraction({
    commandName: "mod",
    subcommand: "score",
    strings: { action: "add" },
    integers: { amount: 3 },
    users: { user: target },
    member: createGuildMember(),
  });
  let added: number | undefined;
  const db = createDb({
    isMod: () => Promise.resolve(true),
    addScore: (_guildId: string, userId: string, score: number) => {
      assertEquals(userId, "123456789012345678");
      added = score;
      return Promise.resolve();
    },
  });

  await Mod.mod(asChatInput(interaction), asDb(db));

  assertEquals(added, 3);
  const payload = getLastCall(interaction, "editReply")?.args[0];
  const card = cardFromPayload(payload);
  assertMatch(String(card.title), /success|added|score/i);
  assertEquals(
    componentsFromPayload(payload)[0].accent_color,
    CardColor.Success,
  );
});

Deno.test("Mod.mod removes score by amount", async () => {
  const target = {
    id: "123456789012345678",
    username: "target",
    tag: "target#0",
  };
  const interaction = createInteraction({
    commandName: "mod",
    subcommand: "score",
    strings: { action: "remove" },
    integers: { amount: 2 },
    users: { user: target },
    member: createGuildMember(),
  });
  let removedAmount: number | undefined;
  const db = createDb({
    isMod: () => Promise.resolve(true),
    removeScore: (_guildId: string, userId: string, amount: number) => {
      assertEquals(userId, "123456789012345678");
      removedAmount = amount;
      return Promise.resolve();
    },
    unsetScore: () => Promise.resolve(),
  });

  await Mod.mod(asChatInput(interaction), asDb(db));

  assertEquals(removedAmount, 2);
});

Deno.test("Mod.mod checks the amount of every score action", async () => {
  const run = async (action: string, amount: number) => {
    const writes: string[] = [];
    const write = (name: string) => (...args: unknown[]) => {
      writes.push(`${name}:${args[2]}`);
      return Promise.resolve();
    };
    const interaction = createInteraction({
      commandName: "mod",
      subcommand: "score",
      strings: { action },
      integers: { amount },
      member: createGuildMember(),
    });
    await Mod.mod(
      asChatInput(interaction),
      asDb(createDb({
        isMod: () => Promise.resolve(true),
        // The user already has points.
        getScore: () => Promise.resolve({ score: 10 }),
        addScore: write("add"),
        removeScore: write("remove"),
        unsetScore: write("unset"),
        setScore: write("set"),
      })),
    );
    const payload = getLastCall(interaction, "editReply")?.args[0];
    const failed = componentsFromPayload(payload)[0].accent_color ===
      CardColor.Error;
    return { writes, failed };
  };

  assertEquals(await run("set", 0), { writes: ["set:0"], failed: false });
  assertEquals(await run("add", 1), { writes: ["add:1"], failed: false });
  assertEquals(await run("remove", 1), { writes: ["remove:1"], failed: false });
  for (
    const [action, amount] of [
      ["set", -1],
      ["add", 0],
      ["add", -50],
      ["remove", 0],
      ["remove", -1],
    ] as const
  ) {
    assertEquals(await run(action, amount), { writes: [], failed: true });
  }
});

Deno.test("Mod.mod sets score and reports invalid actions", async () => {
  const target = {
    id: "123456789012345678",
    username: "target",
    tag: "target#0",
  };
  const interaction = createInteraction({
    commandName: "mod",
    subcommand: "score",
    strings: { action: "set" },
    integers: { amount: 0 },
    users: { user: target },
    member: createGuildMember(),
  });
  let setScore: number | undefined;
  const db = createDb({
    isMod: () => Promise.resolve(true),
    getScore: () => Promise.resolve(null),
    setScore: (_guildId: string, _userId: string, score: number) => {
      setScore = score;
      return Promise.resolve();
    },
  });

  await Mod.mod(asChatInput(interaction), asDb(db));

  assertEquals(setScore, 0);

  const invalidInteraction = createInteraction({
    commandName: "mod",
    subcommand: "score",
    strings: { action: "multiply" },
    integers: { amount: 2 },
    users: { user: target },
    member: createGuildMember(),
  });
  await Mod.mod(asChatInput(invalidInteraction), asDb(db));
  const payload = getLastCall(invalidInteraction, "editReply")?.args[0];
  const card = cardFromPayload(payload);
  assertMatch(String(card.title), /invalid|error/i);
});

Deno.test("Mod.mod delegates grouped subcommands", async () => {
  const originals = {
    delay: Delay.delay,
    timeout: Timeout.timeout,
    championship: Championship.championship,
  };
  const delegated: string[] = [];
  // Replace delegated handlers with spies so Mod.mod routing can be checked
  // without executing each submodule's command body here.
  (Delay as unknown as { delay: typeof Delay.delay }).delay = () => {
    delegated.push("delay");
    return Promise.resolve();
  };
  (Timeout as unknown as { timeout: typeof Timeout.timeout }).timeout = () => {
    delegated.push("timeout");
    return Promise.resolve();
  };
  (Championship as unknown as {
    championship: typeof Championship.championship;
  }).championship = () => {
    delegated.push("championship");
    return Promise.resolve();
  };

  try {
    const db = createDb({ isMod: () => Promise.resolve(true) });
    for (const group of ["delay", "timeout", "championship"]) {
      await Mod.mod(
        asChatInput(createInteraction({
          commandName: "mod",
          subcommandGroup: group,
          subcommand: group === "championship" ? "new" : "show",
          member: createGuildMember(),
        })),
        asDb(db),
      );
    }

    assertEquals(delegated, ["delay", "timeout", "championship"]);
  } finally {
    (Delay as unknown as { delay: typeof Delay.delay }).delay = originals.delay;
    (Timeout as unknown as { timeout: typeof Timeout.timeout }).timeout =
      originals.timeout;
    (Championship as unknown as {
      championship: typeof Championship.championship;
    }).championship = originals.championship;
  }
});

Deno.test("Settings.settings enforces owner or administrator permissions", async () => {
  const forbidden = createInteraction({
    commandName: "settings",
    ownerId: "owner-1",
    user: { id: "regular-user", tag: "regular#0001" },
    subcommandGroup: "mods",
    subcommand: "show",
  });
  const db = createDb();

  await Settings.settings(asChatInput(forbidden), asDb(db));

  // Forbidden replies are captured from the fake interaction instead of sent to
  // Discord, making the permission gate easy to assert directly.
  const payload = getLastCall(forbidden, "editReply")?.args[0];
  const card = cardFromPayload(payload);
  assertMatch(String(card.title), /allowed|forbidden|permission|settings/i);

  const admin = createInteraction({
    commandName: "settings",
    admin: true,
    subcommandGroup: "mods",
    subcommand: "show",
  });
  await Settings.settings(
    asChatInput(admin),
    asDb(createDb({ listMods: () => Promise.resolve([]) })),
  );
  assertEquals(getLastCall(admin, "editReply") !== undefined, true);
});

Deno.test("Settings.settings manages mods and channels", async () => {
  const mentionable = createGuildMember({ id: "mod-user" });
  const channel = { id: "channel-2", guildId: "guild-1" };
  const dbCalls: string[] = [];
  const db = createDb({
    addMod: () => {
      dbCalls.push("addMod");
      return Promise.resolve();
    },
    removeMod: () => {
      dbCalls.push("removeMod");
      return Promise.resolve();
    },
    addChannel: () => {
      dbCalls.push("addChannel");
      return Promise.resolve();
    },
    removeChannel: () => {
      dbCalls.push("removeChannel");
      return Promise.resolve();
    },
    listMods: () =>
      Promise.resolve([modelRow({ isUser: true, mentionableId: "mod-user" })]),
    listChannels: () => Promise.resolve([modelRow({ channelId: "channel-2" })]),
  });

  const cases = [
    createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "mods",
      subcommand: "add",
      mentionables: { mentionable },
    }),
    createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "mods",
      subcommand: "remove",
      mentionables: { mentionable },
    }),
    createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "channels",
      subcommand: "add",
      channels: { channel },
    }),
    createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "channels",
      subcommand: "remove",
      channels: { channel },
    }),
  ];

  for (const interaction of cases) {
    await Settings.settings(asChatInput(interaction), asDb(db));
  }

  assertEquals(dbCalls, ["addMod", "removeMod", "addChannel", "removeChannel"]);

  const showMods = createInteraction({
    commandName: "settings",
    admin: true,
    subcommandGroup: "mods",
    subcommand: "show",
  });
  await Settings.settings(asChatInput(showMods), asDb(db));
  const modCard = cardFromPayload(
    getLastCall(showMods, "editReply")?.args[0],
  );
  assertMatch(String(modCard.description), /mod-user/);

  const showChannels = createInteraction({
    commandName: "settings",
    admin: true,
    subcommandGroup: "channels",
    subcommand: "show",
  });
  await Settings.settings(asChatInput(showChannels), asDb(db));
  const channelCard = cardFromPayload(
    getLastCall(showChannels, "editReply")?.args[0],
  );
  assertMatch(String(channelCard.description), /channel-2/);
});

Deno.test("Settings.settings manages language and username settings", async () => {
  const dbCalls: string[] = [];
  const db = createDb({
    setLanguage: (_guildId: string, language: string) => {
      dbCalls.push(`setLanguage:${language}`);
      return Promise.resolve();
    },
    unsetLanguage: () => {
      dbCalls.push("unsetLanguage");
      return Promise.resolve(1);
    },
    getUsernameMode: () => Promise.resolve(modelRow({ mode: 2 })),
    setUsernameMode: (_guildId: string, mode: number) => {
      dbCalls.push(`setUsernameMode:${mode}`);
      return Promise.resolve();
    },
  });

  await Settings.settings(
    asChatInput(createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "language",
      subcommand: "set",
      strings: { language: "de_DE" },
    })),
    asDb(db),
  );
  await Settings.settings(
    asChatInput(createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "language",
      subcommand: "unset",
    })),
    asDb(db),
  );
  await Settings.settings(
    asChatInput(createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "username",
      subcommand: "set",
      integers: { mode: 3 },
    })),
    asDb(db),
  );
  await Settings.settings(
    asChatInput(createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "username",
      subcommand: "unset",
    })),
    asDb(db),
  );

  assertEquals(dbCalls, [
    "setLanguage:de_DE",
    "unsetLanguage",
    "setUsernameMode:3",
    "setUsernameMode:4",
  ]);

  const showLanguage = createInteraction({
    commandName: "settings",
    admin: true,
    subcommandGroup: "language",
    subcommand: "show",
  });
  await Settings.settings(
    asChatInput(showLanguage),
    asDb(createDb({ getLanguageCode: () => Promise.resolve("de_DE") })),
  );
  const languageCard = cardFromPayload(
    getLastCall(showLanguage, "editReply")?.args[0],
  );
  assertEquals(languageCard.description, "de_DE");

  const showUsername = createInteraction({
    commandName: "settings",
    admin: true,
    subcommandGroup: "username",
    subcommand: "show",
  });
  await Settings.settings(asChatInput(showUsername), asDb(db));
  const usernameCard = cardFromPayload(
    getLastCall(showUsername, "editReply")?.args[0],
  );
  assertMatch(String(usernameCard.description), /Display|Name|Global/i);
});

Deno.test("Settings.settings manages the leaderboard style", async () => {
  let style = "components";
  const db = createDb({
    getLeaderboardStyle: () => Promise.resolve(style),
    setLeaderboardStyle: (_guildId: string, value: string) => {
      if (value === "broken") return Promise.reject(new Error("no database"));
      style = value;
      return Promise.resolve();
    },
    unsetLeaderboardStyle: () => {
      style = "components";
      return Promise.resolve();
    },
  });
  const run = async (subcommand: string, value?: string) => {
    const interaction = createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: "leaderboard",
      subcommand,
      strings: { style: value ?? null },
    });
    await Settings.settings(asChatInput(interaction), asDb(db));
    return cardFromPayload(getLastCall(interaction, "editReply")?.args[0])
      .description;
  };

  assertMatch(await run("set", "image"), /successfully set/);
  assertEquals(await run("show"), "Image");
  assertMatch(await run("set", "broken"), /failed due to: .*no database/);
  assertMatch(await run("unset"), /successfully reset/);
  assertEquals(await run("show"), "Text");
});

Deno.test("Settings.settings reports unavailable languages", async () => {
  let setLanguageCalled = false;

  const interaction = createInteraction({
    commandName: "settings",
    admin: true,
    subcommandGroup: "language",
    subcommand: "set",
    strings: { language: "missing" },
  });
  await Settings.settings(
    asChatInput(interaction),
    asDb(createDb({
      setLanguage: () => {
        setLanguageCalled = true;
        return Promise.resolve();
      },
    })),
  );

  assertEquals(setLanguageCalled, false);
  const payload = getLastCall(interaction, "editReply")?.args[0];
  const card = cardFromPayload(payload);
  assertMatch(String(card.title), /unavailable|not|language/i);
});

Deno.test("Settings.settings reset treats absent language as successful reset", async () => {
  const interaction = createInteraction({
    commandName: "settings",
    admin: true,
    subcommand: "reset",
  });
  const dbCalls: string[] = [];
  const db = createDb({
    resetMods: () => {
      dbCalls.push("resetMods");
      return Promise.resolve(1);
    },
    resetChannels: () => {
      dbCalls.push("resetChannels");
      return Promise.resolve(1);
    },
    setUsernameMode: (_guildId: string, mode: number) => {
      dbCalls.push(`setUsernameMode:${mode}`);
      return Promise.resolve();
    },
    unsetLeaderboardStyle: () => {
      dbCalls.push("unsetLeaderboardStyle");
      return Promise.resolve();
    },
    unsetLanguage: () => {
      dbCalls.push("unsetLanguage");
      return Promise.reject("not set");
    },
  });

  await Settings.settings(asChatInput(interaction), asDb(db));

  assertEquals(dbCalls, [
    "resetMods",
    "resetChannels",
    "setUsernameMode:4",
    "unsetLeaderboardStyle",
    "unsetLanguage",
  ]);
  const payload = getLastCall(interaction, "editReply")?.args[0];
  const card = cardFromPayload(payload);
  assertMatch(String(card.title), /success|reset/i);
});

Deno.test("Score.score shows existing and missing scores", async () => {
  const target = {
    id: "123456789012345678",
    username: "target",
    tag: "target#0",
    displayAvatarURL: () => "https://example.com/target.png",
  };
  const existing = createInteraction({
    commandName: "score",
    subcommand: "show",
    users: { user: target },
  });
  await Score.score(
    asChatInput(existing),
    asDb(createDb({
      getScore: () => Promise.resolve({ position: 2, score: 10 }),
    })),
  );
  const existingCard = cardFromPayload(
    getLastCall(existing, "editReply")?.args[0],
  );
  assertMatch(String(existingCard.description), /target#0/);
  assertMatch(String(existingCard.description), /Position:\*\* #2/);
  assertMatch(String(existingCard.description), /Score:\*\* 10/);

  const self = {
    id: "234567890123456789",
    tag: "self#0",
    displayAvatarURL: () => "https://example.com/self.png",
  };
  const missing = createInteraction({
    commandName: "score",
    subcommand: "show",
    user: self,
  });
  await Score.score(
    asChatInput(missing),
    asDb(createDb({ getScore: () => Promise.resolve(null) })),
  );
  const missingCard = cardFromPayload(
    getLastCall(missing, "editReply")?.args[0],
  );
  assertMatch(String(missingCard.description), /self#0/);
  assertMatch(String(missingCard.description), /N\/A/);
});

Deno.test("Help.help replies for valid and invalid help types", async () => {
  for (const type of ["admin", "mod", "player"]) {
    const interaction = createInteraction({
      commandName: "help",
      strings: { type },
    });
    await Help.help(asChatInput(interaction), asDb(createDb()));
    const payload = getLastCall(interaction, "editReply")?.args[0];
    const card = cardFromPayload(payload);
    assertMatch(String(card.description), /\//);
    // A misspelled language key would show up as "undefined".
    assertEquals(/undefined/.test(JSON.stringify(card)), false);
    const total = componentsFromPayload(payload)
      .map((c) => c.content ?? "").join("").length;
    assertEquals(total <= 4000, true, `${type}: ${total} characters`);
  }

  const invalid = createInteraction({
    commandName: "help",
    strings: { type: "unknown" },
  });
  await Help.help(asChatInput(invalid), asDb(createDb()));
  assertEquals(
    invalid.calls.filter((call) => call.name === "editReply").length,
    1,
  );
  const invalidCard = cardFromPayload(
    getLastCall(invalid, "editReply")?.args[0],
  );
  assertMatch(String(invalidCard.title), /invalid|error/i);
});

Deno.test("Settings.settings shows all settings at once", async () => {
  const show = async (count: number) => {
    const interaction = createInteraction({
      commandName: "settings",
      admin: true,
      subcommand: "show",
    });
    const ids = Array.from(
      { length: count },
      (_, i) => `${10n ** 18n + BigInt(i)}`,
    );
    await Settings.settings(
      asChatInput(interaction),
      asDb(createDb({
        listMods: () =>
          Promise.resolve(
            ids.map((mentionableId, i) =>
              modelRow({ mentionableId, isUser: i % 2 === 0 })
            ),
          ),
        listChannels: () =>
          Promise.resolve(ids.map((channelId) => modelRow({ channelId }))),
        getUsernameMode: () => Promise.resolve(modelRow({ mode: 1 })),
      })),
    );
    return componentsFromPayload(getLastCall(interaction, "editReply")?.args[0])
      .flatMap((c) => c.content ?? []);
  };

  const [title, mods, channels, language, username, leaderboard] = await show(
    2,
  );
  assertMatch(title, /Current Settings/);
  assertMatch(mods, /<@1000000000000000000>, <@&1000000000000000001>$/);
  assertMatch(channels, /<#1000000000000000000>, <#1000000000000000001>$/);
  assertMatch(language, /en_US/);
  assertMatch(username, /Nickname if exists -> Username/);
  assertMatch(leaderboard, /leaderboard style\nText$/);

  const empty = await show(0);
  assertMatch(empty[1], /None/);
  assertMatch(empty[2], /None/);

  const many = await show(300);
  assertMatch(many[1], /\+\d+ · `\/settings mods show`$/);
  assertMatch(many[2], /\+\d+ · `\/settings channels show`$/);
  assertEquals(many.join("").length <= 4000, true);
});

Deno.test("Settings.settings groups the help of its subcommands", async () => {
  const sections = {
    mods: ["mods"],
    channels: ["channels"],
    language: ["language"],
    username: ["username"],
    leaderboard: ["leaderboard"],
    "": ["mods", "channels", "language", "username", "leaderboard", "reset"],
  };
  for (const [group, expected] of Object.entries(sections)) {
    const interaction = createInteraction({
      commandName: "settings",
      admin: true,
      subcommandGroup: group || null,
      subcommand: "help",
    });
    await Settings.settings(asChatInput(interaction), asDb(createDb()));
    const texts = componentsFromPayload(
      getLastCall(interaction, "editReply")?.args[0],
    ).flatMap((c) => c.content ?? []);

    // The first text is the title, the last one the credits.
    const groups = texts.slice(1, -1);
    assertEquals(groups.length, expected.length);
    expected.forEach((name, i) =>
      assertMatch(groups[i], new RegExp(`/settings ${name}`))
    );
    assertEquals(/undefined/.test(texts.join("")), false);
    assertEquals(texts.join("").length <= 4000, true);
  }
});

Deno.test("Leaderboard.leaderboard formats top ranks and runner-up table", async () => {
  // Six scores exercise both the themed top-five fields and the overflow
  // runner-up table.
  const members = Object.fromEntries(
    Array.from({ length: 6 }, (_, index) => {
      const id = `user-${index + 1}`;
      return [id, createGuildMember({ id, username: `user${index + 1}` })];
    }),
  );
  const scores = Array.from(
    { length: 6 },
    (_, index) => modelRow({ userId: `user-${index + 1}`, score: 10 - index }),
  );
  const interaction = createInteraction({
    commandName: "leaderboard",
    members,
  });
  const db = createDb({
    getScores: () => Promise.resolve(scores),
    getUsernameMode: () => Promise.resolve(modelRow({ mode: 4 })),
  });

  await Leaderboard.leaderboard(asChatInput(interaction), asDb(db));

  const payload = getLastCall(interaction, "editReply")?.args[0];
  const description = String(cardFromPayload(payload).description);
  assertMatch(description, /Champion\n\*\*1\. user1\*\*\n10 /);
  assertMatch(description, /🥈 \*\*2\. user2\*\*/);
  assertMatch(description, /6 {2}\| user6 \| 5/);
  const thumbnail = componentsFromPayload(payload).find((c) => c.accessory)
    ?.accessory as { media: { url: string } };
  assertEquals(thumbnail.media.url, "https://example.com/avatars/user-1.png");
});

Deno.test("Leaderboard.leaderboard handles empty and missing-member boards", async () => {
  const empty = createInteraction({ commandName: "leaderboard" });
  await Leaderboard.leaderboard(
    asChatInput(empty),
    asDb(createDb({
      getScores: () => Promise.resolve([]),
      getUsernameMode: () => Promise.resolve(modelRow({ mode: 4 })),
    })),
  );
  assertMatch(
    String(
      cardFromPayload(getLastCall(empty, "editReply")?.args[0])
        .description,
    ),
    /not claimed/,
  );

  const missingMember = createInteraction({ commandName: "leaderboard" });
  await Leaderboard.leaderboard(
    asChatInput(missingMember),
    asDb(createDb({
      getScores: () =>
        Promise.resolve([modelRow({ userId: "missing", score: 4 })]),
      getUsernameMode: () => Promise.resolve(modelRow({ mode: 4 })),
    })),
  );
  assertEquals(getLastCall(missingMember, "editReply") !== undefined, true);
});

Deno.test("Settings.settings owner is allowed without administrator permission", async () => {
  const interaction = createInteraction({
    commandName: "settings",
    ownerId: "owner-1",
    user: { id: "owner-1", tag: "owner#0001" },
    subcommandGroup: "mods",
    subcommand: "show",
  });
  interaction.memberPermissions = new PermissionsBitField(0n);

  await Settings.settings(
    asChatInput(interaction),
    asDb(createDb({ listMods: () => Promise.resolve([]) })),
  );

  assertEquals(getLastCall(interaction, "editReply") !== undefined, true);
});

Deno.test("Delay.delay replies for set, unset, show, and invalid subcommands", async () => {
  const user = {
    id: "123456789012345678",
    username: "target",
    tag: "target#0",
  };
  const db = createDb({
    setDelay: () => Promise.resolve(),
    unsetDelay: () => Promise.resolve(true),
  });

  for (const subcommand of ["set", "unset", "show"]) {
    const interaction = createInteraction({
      commandName: "mod",
      subcommand,
      users: { user },
      integers: { days: 1, hours: 2, minutes: 3, seconds: 4 },
    });
    await Delay.delay(asChatInput(interaction), asDb(db));
    assertEquals(getLastCall(interaction, "editReply") !== undefined, true);
  }

  const invalid = createInteraction({
    commandName: "mod",
    subcommand: "invalid",
    users: { user },
  });
  await Delay.delay(asChatInput(invalid), asDb(db));
  const card = cardFromPayload(
    getLastCall(invalid, "editReply")?.args[0],
  );
  assertMatch(String(card.title), /invalid|error/i);
});

Deno.test("Timeout.timeout replies for set, unset, show, and invalid subcommands", async () => {
  const user = {
    id: "123456789012345678",
    username: "target",
    tag: "target#0",
  };
  const db = createDb({
    setTimeout: () => Promise.resolve(),
    unsetTimeout: () => Promise.resolve(true),
  });

  for (const subcommand of ["set", "unset", "show"]) {
    const interaction = createInteraction({
      commandName: "mod",
      subcommand,
      users: { user },
      integers: { days: 1, hours: 2, minutes: 3, seconds: 4 },
    });
    await Timeout.timeout(asChatInput(interaction), asDb(db));
    assertEquals(getLastCall(interaction, "editReply") !== undefined, true);
  }

  const invalid = createInteraction({
    commandName: "mod",
    subcommand: "invalid",
    users: { user },
  });
  await Timeout.timeout(asChatInput(invalid), asDb(db));
  const card = cardFromPayload(
    getLastCall(invalid, "editReply")?.args[0],
  );
  assertMatch(String(card.title), /invalid|error/i);
});

Deno.test("Championship.championship replies for new and invalid subcommands", async () => {
  const db = createDb({ getScores: () => Promise.resolve([]) });
  const create = createInteraction({
    commandName: "mod",
    subcommand: "new",
  });

  await Championship.championship(asChatInput(create), asDb(db));
  assertEquals(getLastCall(create, "editReply") !== undefined, true);

  const invalid = createInteraction({
    commandName: "mod",
    subcommand: "invalid",
  });
  await Championship.championship(asChatInput(invalid), asDb(db));
  const card = cardFromPayload(
    getLastCall(invalid, "editReply")?.args[0],
  );
  assertMatch(String(card.title), /invalid|error/i);
});

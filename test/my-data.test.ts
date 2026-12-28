/**
 * Tests `/my-data` with fake Discord interactions and a mocked database:
 * the JSON export, the delete confirmation flow, and the empty case.
 */
import { assert, assertEquals } from "@std/assert";
import {
  type AttachmentBuilder,
  type ChatInputCommandInteraction,
  ComponentType,
} from "discord.js";
import type Database from "../src/data/postgres.ts";
import MyData, {
  DELETE_CANCEL_ID,
  DELETE_CONFIRM_ID,
  LOG_CHANNEL_ENV,
} from "../src/myData.ts";
import {
  componentsFromPayload,
  createDb,
  createInteraction,
  embedJsonFromPayload,
  enLanguage,
  getLastCall,
} from "./helpers.ts";

const asChatInput = (interaction: ReturnType<typeof createInteraction>) =>
  interaction as unknown as ChatInputCommandInteraction;
const asDb = (db: ReturnType<typeof createDb>) => db as unknown as Database;

const buttonIds = (payload: unknown) =>
  componentsFromPayload(payload)
    .filter((c) => c.type === ComponentType.Button)
    .map((c) => c.custom_id);

const USER = { id: "123456789012345678", tag: "player#0" };

const STORED = {
  scores: [{ serverId: "guild-1", score: 250 }, {
    serverId: "guild-2",
    score: 3,
  }],
  modEntries: [{ serverId: "guild-1" }],
  delays: [{ serverId: "guild-1", seconds: 60 }],
  timeouts: [{ serverId: "guild-2", until: "2027-01-01T00:00:00.000Z" }],
};

/**
 * A fake interaction whose delete prompt resolves with a click on `buttonId`,
 * or times out when it is null. Returns what the click was updated with.
 */
function createDeleteInteraction(buttonId: string | null) {
  const interaction = createInteraction({
    commandName: "my-data",
    subcommand: "delete",
    user: USER,
  });
  const updates: unknown[] = [];
  const editReply = interaction.editReply;
  interaction.editReply = (...args: unknown[]) => {
    editReply(...args);
    return Promise.resolve({
      awaitMessageComponent: (
        options: { filter: (i: { user: { id: string } }) => boolean },
      ) => {
        // The prompt must ignore clicks by anyone but the invoking user.
        assertEquals(options.filter({ user: { id: "someone-else" } }), false);
        assert(options.filter({ user: USER }));
        if (buttonId == null) {
          return Promise.reject(
            Object.assign(new Error("time"), {
              code: "InteractionCollectorError",
            }),
          );
        }
        return Promise.resolve({
          customId: buttonId,
          update: (payload: unknown) => {
            updates.push(payload);
            return Promise.resolve();
          },
        });
      },
    });
  };
  return { interaction, updates };
}

Deno.test("MyData download attaches the user's data as JSON", async () => {
  const interaction = createInteraction({
    commandName: "my-data",
    subcommand: "download",
    user: USER,
  });
  const db = createDb({
    getUserData: (userId: string) => {
      assertEquals(userId, USER.id);
      return Promise.resolve(STORED);
    },
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  const payload = getLastCall(interaction, "editReply")?.args[0] as {
    files: AttachmentBuilder[];
  };
  assertEquals(payload.files.length, 1);
  assertEquals(payload.files[0].name, `my-data-${USER.id}.json`);
  const exported = JSON.parse(
    new TextDecoder().decode(payload.files[0].attachment as Uint8Array),
  );
  assertEquals(exported.userId, USER.id);
  // The file is only visible if a component refers to it.
  assertEquals(
    componentsFromPayload(payload).find((c) => c.type === ComponentType.File)
      ?.file,
    { url: `attachment://my-data-${USER.id}.json` },
  );
  assertEquals(exported.scores, STORED.scores);
  assertEquals(exported.moderatorEntries, STORED.modEntries);
  assertEquals(exported.delays, STORED.delays);
  assertEquals(exported.timeouts, STORED.timeouts);
  assert(!Number.isNaN(Date.parse(exported.exportedAt)));

  const embed = embedJsonFromPayload(payload);
  assertEquals(embed.title, enLanguage.obj.my_data_download_title);
  assert(String(embed.description).includes("**Scores:** 2"));
  assert(String(embed.description).includes("**Moderator entries:** 1"));
});

Deno.test("MyData counts delays and timeouts as stored data", async () => {
  const interaction = createInteraction({
    commandName: "my-data",
    subcommand: "download",
    user: USER,
  });
  const db = createDb({
    getUserData: () =>
      Promise.resolve({ ...STORED, scores: [], modEntries: [] }),
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  const text = JSON.stringify(
    componentsFromPayload(getLastCall(interaction, "editReply")?.args[0]),
  );
  assert(text.includes("**Delays and timeouts:** 2"));
});

Deno.test("MyData replies ephemerally", async () => {
  const interaction = createInteraction({
    commandName: "my-data",
    subcommand: "download",
    user: USER,
  });
  const db = createDb({ getUserData: () => Promise.resolve(STORED) });

  await MyData.myData(asChatInput(interaction), asDb(db));

  const defer = getLastCall(interaction, "deferReply")?.args[0] as {
    flags: number;
  };
  assertEquals(defer.flags, 64); // MessageFlags.Ephemeral
});

Deno.test("MyData works outside a guild, in English", async () => {
  const interaction = createInteraction({
    commandName: "my-data",
    subcommand: "download",
    user: USER,
  });
  (interaction as { guildId: string | null }).guildId = null;
  const db = createDb({
    getLanguageCode: () => {
      throw new Error("no guild language outside a guild");
    },
    getUserData: () => Promise.resolve(STORED),
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  const embed = embedJsonFromPayload(
    getLastCall(interaction, "editReply")?.args[0],
  );
  assertEquals(embed.title, enLanguage.obj.my_data_download_title);
});

for (const subcommand of ["download", "delete"]) {
  Deno.test(`MyData ${subcommand} reports when nothing is stored`, async () => {
    const interaction = createInteraction({
      commandName: "my-data",
      subcommand,
      user: USER,
    });
    let deleted = false;
    const db = createDb({
      getUserData: () =>
        Promise.resolve({
          scores: [],
          modEntries: [],
          delays: [],
          timeouts: [],
        }),
      deleteUserData: () => {
        deleted = true;
        return Promise.resolve({ scores: 0, modEntries: 0, restrictions: 2 });
      },
    });

    await MyData.myData(asChatInput(interaction), asDb(db));

    const payload = getLastCall(interaction, "editReply")?.args[0] as {
      files?: unknown[];
      components?: unknown[];
    };
    assertEquals(
      embedJsonFromPayload(payload).title,
      enLanguage.obj.my_data_nothing_stored_title,
    );
    assertEquals(payload.files, undefined);
    assertEquals(buttonIds(payload), []);
    assertEquals(deleted, false);
  });
}

Deno.test("MyData delete deletes only after confirmation", async () => {
  const { interaction, updates } = createDeleteInteraction(DELETE_CONFIRM_ID);
  const deletedFor: string[] = [];
  const db = createDb({
    getUserData: () => Promise.resolve(STORED),
    deleteUserData: (userId: string) => {
      deletedFor.push(userId);
      return Promise.resolve({ scores: 2, modEntries: 1, restrictions: 2 });
    },
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  const prompt = getLastCall(interaction, "editReply")?.args[0] as {
    components: unknown[];
  };
  assertEquals(
    embedJsonFromPayload(prompt).title,
    enLanguage.obj.my_data_delete_confirm_title,
  );
  assertEquals(
    buttonIds(prompt),
    [DELETE_CONFIRM_ID, DELETE_CANCEL_ID],
  );
  assertEquals(deletedFor, [USER.id]);
  assertEquals(updates.length, 1);
  const done = updates[0] as { components: unknown[] };
  assertEquals(buttonIds(done), []);
  const embed = embedJsonFromPayload(done);
  assertEquals(embed.title, enLanguage.obj.my_data_delete_success_title);
  assert(String(embed.description).includes("**Scores:** 2"));
});

Deno.test("MyData delete keeps the data when cancelled", async () => {
  const { interaction, updates } = createDeleteInteraction(DELETE_CANCEL_ID);
  let deleted = false;
  const db = createDb({
    getUserData: () => Promise.resolve(STORED),
    deleteUserData: () => {
      deleted = true;
      return Promise.resolve({ scores: 0, modEntries: 0, restrictions: 2 });
    },
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  assertEquals(deleted, false);
  assertEquals(
    embedJsonFromPayload(updates[0]).title,
    enLanguage.obj.my_data_delete_cancelled_title,
  );
});

Deno.test("MyData delete keeps the data when nobody confirms", async () => {
  const { interaction, updates } = createDeleteInteraction(null);
  let deleted = false;
  const db = createDb({
    getUserData: () => Promise.resolve(STORED),
    deleteUserData: () => {
      deleted = true;
      return Promise.resolve({ scores: 0, modEntries: 0, restrictions: 2 });
    },
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  assertEquals(deleted, false);
  assertEquals(updates.length, 0);
  const last = getLastCall(interaction, "editReply")?.args[0] as {
    components: unknown[];
  };
  assertEquals(buttonIds(last), []);
  assertEquals(
    embedJsonFromPayload(last).title,
    enLanguage.obj.my_data_delete_timeout_title,
  );
});

const LOG_CHANNEL_ID = "log-channel-1";

/**
 * Runs `fn` with {@link LOG_CHANNEL_ENV} set to `channelId` (or unset when
 * null), and restores the previous value afterwards.
 */
async function withLogChannelEnv(
  channelId: string | null,
  fn: () => Promise<void>,
) {
  const previous = Deno.env.get(LOG_CHANNEL_ENV);
  if (channelId == null) Deno.env.delete(LOG_CHANNEL_ENV);
  else Deno.env.set(LOG_CHANNEL_ENV, channelId);
  try {
    await fn();
  } finally {
    if (previous == null) Deno.env.delete(LOG_CHANNEL_ENV);
    else Deno.env.set(LOG_CHANNEL_ENV, previous);
  }
}

/**
 * Gives `interaction` a fake client whose channel `LOG_CHANNEL_ID` records
 * what is sent to it. `channel: null` makes the fetch fail; `sendable: false`
 * returns a channel the bot cannot post in.
 */
function attachLogChannel(
  interaction: object,
  options: { channel?: null; sendable?: boolean } = {},
) {
  const sent: { content: string; allowedMentions: unknown }[] = [];
  const fetched: string[] = [];
  Object.assign(interaction, {
    client: {
      channels: {
        fetch: (id: string) => {
          fetched.push(id);
          if (options.channel === null) {
            return Promise.reject(new Error("Unknown Channel"));
          }
          return Promise.resolve({
            isSendable: () => options.sendable ?? true,
            send: (payload: { content: string; allowedMentions: unknown }) => {
              sent.push(payload);
              return Promise.resolve();
            },
          });
        },
      },
    },
  });
  return { sent, fetched };
}

/** Replaces console.error while `fn` runs and returns what was logged. */
async function captureConsoleError(fn: () => Promise<void>) {
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => logged.push(args);
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return logged;
}

Deno.test("MyData download is logged to the log channel", async () => {
  const interaction = createInteraction({
    commandName: "my-data",
    subcommand: "download",
    user: USER,
  });
  const { sent, fetched } = attachLogChannel(interaction);
  const db = createDb({ getUserData: () => Promise.resolve(STORED) });

  await withLogChannelEnv(LOG_CHANNEL_ID, async () => {
    await MyData.myData(asChatInput(interaction), asDb(db));
  });

  assertEquals(fetched, [LOG_CHANNEL_ID]);
  assertEquals(sent, [{
    content: `<@${USER.id}> (${USER.tag}) downloaded their data`,
    allowedMentions: { parse: [] },
  }]);
});

Deno.test("MyData delete is logged only once the data is deleted", async () => {
  for (const buttonId of [DELETE_CONFIRM_ID, DELETE_CANCEL_ID, null]) {
    const { interaction } = createDeleteInteraction(buttonId);
    const { sent } = attachLogChannel(interaction);
    const db = createDb({
      getUserData: () => Promise.resolve(STORED),
      deleteUserData: () =>
        Promise.resolve({ scores: 2, modEntries: 1, restrictions: 2 }),
    });

    await withLogChannelEnv(LOG_CHANNEL_ID, async () => {
      await MyData.myData(asChatInput(interaction), asDb(db));
    });

    assertEquals(
      sent.map((m) => m.content),
      buttonId === DELETE_CONFIRM_ID
        ? [`<@${USER.id}> (${USER.tag}) deleted their data`]
        : [],
    );
  }
});

Deno.test("MyData logs nothing when no data is stored", async () => {
  const interaction = createInteraction({
    commandName: "my-data",
    subcommand: "download",
    user: USER,
  });
  const { fetched } = attachLogChannel(interaction);
  const db = createDb({
    getUserData: () =>
      Promise.resolve({ scores: [], modEntries: [], delays: [], timeouts: [] }),
  });

  await withLogChannelEnv(LOG_CHANNEL_ID, async () => {
    await MyData.myData(asChatInput(interaction), asDb(db));
  });

  assertEquals(fetched, []);
});

for (const value of [null, "", "  "]) {
  Deno.test(
    `MyData does not log when ${LOG_CHANNEL_ENV} is ${JSON.stringify(value)}`,
    async () => {
      const interaction = createInteraction({
        commandName: "my-data",
        subcommand: "download",
        user: USER,
      });
      const { fetched } = attachLogChannel(interaction);
      const db = createDb({ getUserData: () => Promise.resolve(STORED) });

      const logged = await captureConsoleError(() =>
        withLogChannelEnv(value, async () => {
          await MyData.myData(asChatInput(interaction), asDb(db));
        })
      );

      assertEquals(fetched, []);
      assertEquals(logged, []);
    },
  );
}

for (
  const [name, options] of [
    ["cannot be fetched", { channel: null }],
    ["is not sendable", { sendable: false }],
  ] as const
) {
  Deno.test(
    `MyData still answers and writes to the console when the log channel ${name}`,
    async () => {
      const interaction = createInteraction({
        commandName: "my-data",
        subcommand: "download",
        user: USER,
      });
      const { sent } = attachLogChannel(interaction, options);
      const db = createDb({ getUserData: () => Promise.resolve(STORED) });

      const logged = await captureConsoleError(() =>
        withLogChannelEnv(LOG_CHANNEL_ID, async () => {
          await MyData.myData(asChatInput(interaction), asDb(db));
        })
      );

      assertEquals(sent, []);
      assertEquals(
        embedJsonFromPayload(getLastCall(interaction, "editReply")?.args[0])
          .title,
        enLanguage.obj.my_data_download_title,
      );
      assertEquals(logged.length, 1);
      const message = String(logged[0][0]);
      assert(message.includes(LOG_CHANNEL_ID));
      assert(message.includes("downloaded their data"));
    },
  );
}

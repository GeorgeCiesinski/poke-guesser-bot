/**
 * Tests `/my-data` with fake Discord interactions and a mocked database:
 * the JSON export, the delete confirmation flow, and the empty case.
 */
import { assert, assertEquals } from "@std/assert";
import type {
  AttachmentBuilder,
  ChatInputCommandInteraction,
} from "discord.js";
import type Database from "../src/data/postgres.ts";
import MyData, { DELETE_CANCEL_ID, DELETE_CONFIRM_ID } from "../src/myData.ts";
import {
  createDb,
  createInteraction,
  embedJsonFromPayload,
  enLanguage,
  getLastCall,
} from "./helpers.ts";

const asChatInput = (interaction: ReturnType<typeof createInteraction>) =>
  interaction as unknown as ChatInputCommandInteraction;
const asDb = (db: ReturnType<typeof createDb>) => db as unknown as Database;

const USER = { id: "123456789012345678", tag: "player#0" };

const STORED = {
  scores: [{ serverId: "guild-1", score: 250 }, {
    serverId: "guild-2",
    score: 3,
  }],
  modEntries: [{ serverId: "guild-1" }],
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
  assertEquals(exported.scores, STORED.scores);
  assertEquals(exported.moderatorEntries, STORED.modEntries);
  assert(!Number.isNaN(Date.parse(exported.exportedAt)));

  const embed = embedJsonFromPayload(payload);
  assertEquals(embed.title, enLanguage.obj.my_data_download_title);
  assert(String(embed.description).includes("**Scores:** 2"));
  assert(String(embed.description).includes("**Moderator entries:** 1"));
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
      getUserData: () => Promise.resolve({ scores: [], modEntries: [] }),
      deleteUserData: () => {
        deleted = true;
        return Promise.resolve({ scores: 0, modEntries: 0 });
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
    assertEquals(payload.components, undefined);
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
      return Promise.resolve({ scores: 2, modEntries: 1 });
    },
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  const prompt = getLastCall(interaction, "editReply")?.args[0] as {
    components: { toJSON(): { components: { custom_id: string }[] } }[];
  };
  assertEquals(
    embedJsonFromPayload(prompt).title,
    enLanguage.obj.my_data_delete_confirm_title,
  );
  assertEquals(
    prompt.components[0].toJSON().components.map((c) => c.custom_id),
    [DELETE_CONFIRM_ID, DELETE_CANCEL_ID],
  );
  assertEquals(deletedFor, [USER.id]);
  assertEquals(updates.length, 1);
  const done = updates[0] as { components: unknown[] };
  assertEquals(done.components, []);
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
      return Promise.resolve({ scores: 0, modEntries: 0 });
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
      return Promise.resolve({ scores: 0, modEntries: 0 });
    },
  });

  await MyData.myData(asChatInput(interaction), asDb(db));

  assertEquals(deleted, false);
  assertEquals(updates.length, 0);
  const last = getLastCall(interaction, "editReply")?.args[0] as {
    components: unknown[];
  };
  assertEquals(last.components, []);
  assertEquals(
    embedJsonFromPayload(last).title,
    enLanguage.obj.my_data_delete_timeout_title,
  );
});

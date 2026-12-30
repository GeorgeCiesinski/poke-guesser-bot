/**
 * Integration tests for the Sequelize persistence layer against a real
 * PostgreSQL database. They are skipped unless POSTGRES_HOST or DATABASE_URL
 * is set, and use the same POSTGRES_* variables as the bot. Locally:
 *
 *   docker run -d --rm -p 127.0.0.1:5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18
 *   POSTGRES_HOST=localhost POSTGRES_DB=postgres deno task test
 *
 * CI provides a PostgreSQL service container for them.
 */
import { assertEquals, assertRejects } from "@std/assert";
import {
  type GuildChannel,
  type GuildMember,
  GuildMember as GuildMemberClass,
  type Role,
} from "discord.js";
import Database from "../src/data/postgres.ts";

const hasDatabase = Boolean(
  Deno.env.get("DATABASE_URL")?.trim() || Deno.env.get("POSTGRES_HOST"),
);

/** A role-like mentionable; plain objects are treated as roles by Util.isUser. */
function mentionable(guildId: string, id: string) {
  return { id, guild: { id: guildId } } as unknown as GuildMember | Role;
}

function channel(guildId: string, id: string) {
  return { id, guildId } as unknown as GuildChannel;
}

Deno.test({
  name: "Database (PostgreSQL integration)",
  ignore: !hasDatabase,
  // Sequelize keeps a connection pool open across steps; it is closed at the end.
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async (t) => {
    const db = new Database();
    // Each run uses fresh ids so it never collides with earlier runs' rows.
    const guild = `it-${crypto.randomUUID()}`;
    try {
      await db.connect();
      await db.prepareDb();

      await t.step("prepareDb is idempotent", async () => {
        await db.prepareDb();
      });

      await t.step("addScore creates, then increments", async () => {
        await db.addScore(guild, "user-a", 1);
        await db.addScore(guild, "user-a", 2);
        assertEquals((await db.getScore(guild, "user-a"))?.score, 3);
      });

      await t.step("addScore does not lose concurrent updates", async () => {
        await db.addScore(guild, "user-b", 1);
        await Promise.all(
          Array.from({ length: 10 }, () => db.addScore(guild, "user-b", 1)),
        );
        assertEquals((await db.getScore(guild, "user-b"))?.score, 11);
      });

      await t.step("addScore rejects non-positive amounts", async () => {
        await assertRejects(() => db.addScore(guild, "user-a", 0));
      });

      await t.step("scores are ranked by score", async () => {
        await db.setScore(guild, "user-c", 100);
        const ranked = await db.getScores(guild);
        assertEquals(
          ranked.map((row) => row.getDataValue("userId")),
          ["user-c", "user-b", "user-a"],
        );
        assertEquals((await db.getScore(guild, "user-b"))?.position, 2);
        assertEquals(await db.getScore(guild, "nobody"), null);
      });

      await t.step("removeScore subtracts or unsets", async () => {
        await db.removeScore(guild, "user-c", 40);
        assertEquals((await db.getScore(guild, "user-c"))?.score, 60);
        // Removing more than the user has deletes the row.
        await db.removeScore(guild, "user-c", 1000);
        assertEquals(await db.getScore(guild, "user-c"), null);
        await assertRejects(() => db.unsetScore(guild, "user-c"));
      });

      await t.step("resetScores only clears its own guild", async () => {
        const other = `${guild}-championship`;
        await db.setScore(guild, "user-c", 5);
        await db.setScore(other, "user-c", 5);
        assertEquals(await db.resetScores(guild), 3);
        assertEquals(await db.getScores(guild), []);
        assertEquals(await db.resetScores(other), 1);
      });

      await t.step(
        "encounters: add, read, clear returns row count",
        async () => {
          await db.addEncounter(guild, "chan", "25", "id");
          await db.addEncounter(guild, "chan", "pikachu", "en");
          const names = (await db.getEncounter(guild, "chan"))
            .map((row) => row.getDataValue("name"))
            .sort();
          assertEquals(names, ["25", "pikachu"]);
          // The catch flow relies on this count to award only one winner.
          assertEquals(await db.clearEncounters(guild, "chan"), 2);
          assertEquals(await db.clearEncounters(guild, "chan"), 0);
        },
      );

      await t.step("artwork set, update, unset", async () => {
        assertEquals(await db.artworkExists(guild, "chan"), false);
        await db.setArtwork(guild, "chan", "https://example.com/a.png");
        await db.setArtwork(guild, "chan", "https://example.com/b.png");
        assertEquals(
          await db.getArtwork(guild, "chan"),
          "https://example.com/b.png",
        );
        await db.unsetArtwork(guild, "chan");
        assertEquals(await db.artworkExists(guild, "chan"), false);
      });

      await t.step("encounter message set, replace, unset", async () => {
        assertEquals(await db.getEncounterMessage(guild, "chan"), null);
        await db.setEncounterMessage(guild, "chan", "1");
        await db.setEncounterMessage(guild, "chan", "2");
        await db.setEncounterMessage(guild, "other", "3");
        assertEquals(await db.getEncounterMessage(guild, "chan"), "2");
        await db.unsetEncounterMessage(guild, "chan");
        assertEquals(await db.getEncounterMessage(guild, "chan"), null);
        assertEquals(await db.getEncounterMessage(guild, "other"), "3");
        await db.unsetEncounterMessage(guild, "other");
      });

      await t.step("last explore stores millisecond timestamps", async () => {
        const now = Date.now();
        await db.setLastExplore(guild, "chan", now);
        assertEquals(await db.lastExploreExists(guild, "chan"), true);
        // BIGINT comes back from pg as a string; compare numerically.
        assertEquals(Number(await db.getLastExplore(guild, "chan")), now);
        await db.unsetLastExplore(guild, "chan");
        assertEquals(await db.lastExploreExists(guild, "chan"), false);
      });

      await t.step("lightning loops", async () => {
        await db.setLightningLoops(guild, "chan", 3);
        await db.setLightningLoops(guild, "chan", 2);
        assertEquals(await db.getLightningLoops(guild, "chan"), 2);
        await db.unsetLightningLoops(guild, "chan");
        assertEquals(await db.lightningExists(guild, "chan"), false);
      });

      await t.step("mods: add, detect duplicates, remove", async () => {
        const role = mentionable(guild, "role-1");
        assertEquals(await db.isMod(role), false);
        await db.addMod(role);
        assertEquals(await db.isMod(role), true);
        await assertRejects(() => db.addMod(role));
        assertEquals((await db.listMods(guild)).length, 1);
        assertEquals(await db.removeMod(role), 1);
        await assertRejects(() => db.removeMod(role));
        await db.addMod(role);
        assertEquals(await db.resetMods(guild), 1);
      });

      await t.step("allowed channels", async () => {
        const allowed = channel(guild, "chan-1");
        assertEquals(await db.isAnyAllowedChannel(guild), false);
        await db.addChannel(allowed);
        assertEquals(await db.isAllowedChannel(allowed), true);
        assertEquals(await db.isAnyAllowedChannel(guild), true);
        await assertRejects(() => db.addChannel(allowed));
        assertEquals(await db.removeChannel(allowed), 1);
        await assertRejects(() => db.removeChannel(allowed));
        await db.addChannel(allowed);
        assertEquals(await db.resetChannels(guild), 1);
      });

      await t.step("user data: export and delete across guilds", async () => {
        // A second guild checks that both span every guild, and a role with
        // the user's id checks that only direct user mod entries count.
        const user = `it-user-${crypto.randomUUID()}`;
        const otherGuild = `${guild}-other`;
        const member = {
          id: user,
          guild: { id: guild },
        } as unknown as GuildMember;
        Object.setPrototypeOf(member, GuildMemberClass.prototype);
        try {
          await db.setScore(guild, user, 7);
          await db.setScore(otherGuild, user, 3);
          await db.setScore(guild, "someone-else", 1);
          await db.addMod(member);
          await db.addMod(mentionable(otherGuild, user));
          const until = Date.now() + 60_000;
          await db.setDelay(guild, user, 30);
          await db.setTimeout(guild, user, until);

          assertEquals(await db.getUserData(user), {
            scores: [
              { serverId: guild, score: 7 },
              // otherGuild extends guild, so it sorts after it.
              { serverId: otherGuild, score: 3 },
            ],
            modEntries: [{ serverId: guild }],
            delays: [{ serverId: guild, seconds: 30 }],
            timeouts: [{
              serverId: guild,
              until: new Date(until).toISOString(),
            }],
          });

          assertEquals(await db.deleteUserData(user), {
            scores: 2,
            modEntries: 1,
            restrictions: 2,
          });
          assertEquals(await db.getUserData(user), {
            scores: [],
            modEntries: [],
            delays: [],
            timeouts: [],
          });
          assertEquals((await db.getScore(guild, "someone-else"))?.score, 1);
          // The role entry is not personal data and stays.
          assertEquals(await db.isMod(mentionable(otherGuild, user)), true);
        } finally {
          await db.deleteUserData(user);
          await db.unsetScore(guild, "someone-else").catch(() => {});
          await db.resetMods(otherGuild);
        }
      });

      await t.step("delays: set, replace, unset per guild", async () => {
        assertEquals(await db.getDelay(guild, "user-a"), null);
        await db.setDelay(guild, "user-a", 10);
        await db.setDelay(guild, "user-a", 20);
        assertEquals(await db.getDelay(guild, "user-a"), 20);
        assertEquals(await db.getDelay(guild, "user-b"), null);
        assertEquals(await db.getDelay(`${guild}-other`, "user-a"), null);
        assertEquals(await db.unsetDelay(guild, "user-a"), true);
        assertEquals(await db.unsetDelay(guild, "user-a"), false);
      });

      await t.step("timeouts: set, replace, expire, unset", async () => {
        const until = Date.now() + 60_000;
        await db.setTimeout(guild, "user-a", until - 1000);
        await db.setTimeout(guild, "user-a", until);
        assertEquals(await db.getTimeout(guild, "user-a"), until);
        assertEquals(await db.unsetTimeout(guild, "user-a"), true);
        await db.setTimeout(guild, "user-a", Date.now() - 1);
        assertEquals(await db.getTimeout(guild, "user-a"), null);
        // Reading an expired timeout also deletes it.
        assertEquals(await db.unsetTimeout(guild, "user-a"), false);
      });

      await t.step("language: default, set, change, unset", async () => {
        assertEquals(await db.getLanguageCode(guild), "en_US");
        await db.setLanguage(guild, "de_DE");
        assertEquals(await db.getLanguageCode(guild), "de_DE");
        await assertRejects(() => db.setLanguage(guild, "de_DE"));
        await db.setLanguage(guild, "en_US");
        assertEquals(await db.getLanguageCode(guild), "en_US");
        await db.unsetLanguage(guild);
        assertEquals(await db.isAnyLanguageSet(guild), false);
        await assertRejects(() => db.unsetLanguage(guild));
      });

      await t.step("username mode", async () => {
        assertEquals(await db.getUsernameMode(guild), null);
        await db.setUsernameMode(guild, 2);
        await db.setUsernameMode(guild, 3);
        assertEquals(
          (await db.getUsernameMode(guild))?.getDataValue("mode"),
          3,
        );
        await assertRejects(() => db.setUsernameMode(guild, 5));
      });

      await t.step("leaderboard style: default, set, unset", async () => {
        assertEquals(await db.getLeaderboardStyle(guild), "components");
        await db.setLeaderboardStyle(guild, "image");
        await db.setLeaderboardStyle(guild, "image");
        assertEquals(await db.getLeaderboardStyle(guild), "image");
        await assertRejects(() => db.setLeaderboardStyle(guild, "hologram"));
        await db.unsetLeaderboardStyle(guild);
        await db.unsetLeaderboardStyle(guild);
        assertEquals(await db.getLeaderboardStyle(guild), "components");
      });
    } finally {
      await cleanUp(db, guild).catch((err) => console.error(err));
      await db.disconnect();
    }
  },
});

/**
 * Removes the rows this run created, via the public API. (There is no API to
 * delete a username mode; that row is left behind under the random guild id.)
 */
async function cleanUp(db: Database, guild: string) {
  for (const row of await db.getScores(guild)) {
    await db.unsetScore(guild, row.getDataValue("userId"));
  }
  await db.resetMods(guild);
  await db.resetChannels(guild);
  await db.unsetLeaderboardStyle(guild);
  if (await db.isAnyLanguageSet(guild)) await db.unsetLanguage(guild);
  await db.clearEncounters(guild, "chan");
}

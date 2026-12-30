/**
 * Tests the drawn leaderboard: name handling, the PNG itself, and how
 * `/leaderboard` attaches it or falls back to text.
 */
import { assert, assertEquals, assertMatch } from "@std/assert";
import { Resvg } from "@resvg/resvg-wasm";
import { ComponentType } from "discord.js";
import Leaderboard from "../src/leaderboard.ts";
import {
  drawableName,
  fitText,
  renderLeaderboard,
} from "../src/leaderboardImage.ts";
import {
  componentsFromPayload,
  createDb,
  createGuildMember,
  createInteraction,
  getLastCall,
  modelRow,
} from "./helpers.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

// Replaces the avatar downloads while `run` is active.
async function withFetch(
  fake: (url: string) => Promise<Response>,
  run: () => Promise<void>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string) => fake(url)) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

const offline = () => Promise.reject(new Error("offline"));

async function showLeaderboard(count: number, style = "image") {
  const ids = Array.from({ length: count }, (_, i) => `user${i + 1}`);
  const interaction = createInteraction({
    commandName: "leaderboard",
    members: Object.fromEntries(
      ids.map((id) => [id, createGuildMember({ id })]),
    ),
  });
  await Leaderboard.leaderboard(
    interaction as never,
    createDb({
      getScores: () =>
        Promise.resolve(
          ids.map((userId, i) => modelRow({ userId, score: 50 - i })),
        ),
      getUsernameMode: () => Promise.resolve(null),
      getLeaderboardStyle: () => Promise.resolve(style),
    }) as never,
  );
  const payload = getLastCall(interaction, "editReply")?.args[0] as {
    files: { name: string; attachment: Uint8Array }[];
  };
  const components = componentsFromPayload(payload);
  return {
    files: payload.files,
    text: components.map((c) => c.content ?? "").join("\n"),
    gallery: components.find((c) => c.type === ComponentType.MediaGallery) as
      | { items: { media: { url: string }; description: string }[] }
      | undefined,
  };
}

Deno.test("drawableName keeps what the font can show", () => {
  assertEquals(drawableName("Łukasz Мяу é", "user"), "Łukasz Мяу é");
  assertEquals(drawableName("𝓐𝓼𝓱 🌊", "user"), "Ash");
  assertEquals(drawableName("タケシ", "brock"), "brock");
  assertEquals(drawableName("Ash サトシ", "ash"), "ash");
  assertEquals(drawableName("🌊🌊", "misty"), "misty");
  assertEquals(drawableName("🌊", "🌊"), "?");
});

Deno.test("fitText shortens only texts that are too wide", () => {
  assertEquals(fitText("Ash", 20, 200), "Ash");
  assertMatch(fitText("averyveryverylongname", 20, 100), /^avery.*…$/);
});

Deno.test("renderLeaderboard draws names with markup and broken avatars", async () => {
  const entry = {
    rank: 1,
    name: `<b>&"Ash'`,
    username: "ash",
    score: 3,
    avatarUrl: "https://example.com/a.png",
  };
  const image = {
    champion: entry,
    eliteFour: [],
    runnerUps: [],
    labels: {
      champion: "Champion",
      championScore: "3",
      eliteFour: "Elite Four",
      runnerUps: "Runner-ups",
    },
  };
  const responses = [
    offline,
    () => Promise.resolve(new Response("missing", { status: 404 })),
    () => Promise.resolve(new Response("not a png")),
  ];
  for (const response of responses) {
    await withFetch(response, async () => {
      const png = await renderLeaderboard(image);
      assertEquals([...png.slice(0, 4)], PNG_SIGNATURE);
    });
  }
});

Deno.test("Leaderboard attaches the image when the guild chose it", async () => {
  await withFetch(offline, async () => {
    const { files, gallery, text } = await showLeaderboard(20);
    assertEquals(files.length, 1);
    assertEquals([...files[0].attachment.slice(0, 4)], PNG_SIGNATURE);
    const [item] = gallery!.items;
    assertEquals(item.media.url, `attachment://${files[0].name}`);
    assertMatch(item.description, /^1\. user1: 50\n2\. user2: 49\n/);
    assert(!text.includes("user1"));
  });
});

Deno.test("Leaderboard uses text by default and for an empty image", async () => {
  await withFetch(offline, async () => {
    const chosen = await showLeaderboard(3, "components");
    assertEquals(chosen.files, []);
    assertEquals(chosen.gallery, undefined);
    assertMatch(chosen.text, /1\. user1/);

    const empty = await showLeaderboard(0);
    assertEquals(empty.files, []);
    assertMatch(empty.text, /not claimed/);
  });
});

Deno.test("Leaderboard falls back to text when drawing fails", async () => {
  const { render } = Resvg.prototype;
  const { error } = console;
  const errors: unknown[] = [];
  Resvg.prototype.render = () => {
    throw new Error("cannot draw");
  };
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    await withFetch(offline, async () => {
      const { files, text } = await showLeaderboard(3);
      assertEquals(files, []);
      assertMatch(text, /1\. user1/);
      assertEquals(errors.length, 1);
    });
  } finally {
    Resvg.prototype.render = render;
    console.error = error;
  }
});

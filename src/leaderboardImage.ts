/**
 * Draws the leaderboard as a PNG in the look of a Poké Ball: the champion and
 * the elite four in the red half, the runner-ups in the white one.
 *
 * The image is written as an SVG and rasterized by resvg. That is WebAssembly,
 * so unlike native canvas libraries it needs no FFI permission and works in the
 * compiled binary.
 */
import { Buffer } from "node:buffer";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import opentype from "opentype.js";
import wasm from "@resvg/resvg-wasm/index_bg.wasm" with { type: "bytes" };
// Bundled, because the Docker image has no fonts installed.
import fontBytes from "./assets/NotoSans-Bold.ttf" with { type: "bytes" };

export type ImageEntry = {
  rank: number;
  name: string;
  /** Shown when the font lacks letters of the name. */
  username: string;
  score: number;
  /** URL of a PNG avatar. */
  avatarUrl: string;
};

export type LeaderboardImage = {
  champion?: ImageEntry;
  eliteFour: ImageEntry[];
  runnerUps: ImageEntry[];
  labels: {
    champion: string;
    /** The champion's score as a sentence. */
    championScore: string;
    eliteFour: string;
    runnerUps: string;
  };
};

/** The parts of opentype.js used here; the package ships no types. */
type Font = {
  charToGlyphIndex(char: string): number;
  getAdvanceWidth(text: string, fontSize: number): number;
};

const FONT_FAMILY = "Noto Sans";
const AVATAR_TIMEOUT_MS = 3000;

const WIDTH = 880;
const PADDING = 32;
const CONTENT_WIDTH = WIDTH - 2 * PADDING;
const GAP = 16;
/** More runner-ups than this are split into two columns. */
const MAX_SINGLE_COLUMN = 5;

const COLOR = {
  red: "#d32f3c",
  dark: "#22242a",
  light: "#f6f6f8",
  row: "#e8e9ee",
  gold: "#ffcb05",
  silver: "#d5dae1",
  bronze: "#e0a067",
  blue: "#9cc3f5",
};
const RING_COLORS: Record<number, string> = {
  1: COLOR.gold,
  2: COLOR.silver,
  3: COLOR.bronze,
};

let font: Font | undefined;
let wasmReady: Promise<void> | undefined;

function getFont(): Font {
  return font ??= opentype.parse(fontBytes.buffer) as Font;
}

/**
 * Prepares a name for the image, which can only show characters of the bundled
 * font. Fancy letters such as "𝓐𝓼𝓱" become plain ones and emoji are dropped.
 * Names with letters the font lacks, for example Japanese ones, are replaced by
 * the username, which Discord limits to Latin letters.
 */
export function drawableName(name: string, username: string): string {
  const hasGlyph = (char: string) => getFont().charToGlyphIndex(char) > 0;
  const clean = (value: string) => {
    const chars = [...value.normalize("NFKC")];
    return {
      text: chars.filter(hasGlyph).join("").replace(/\s+/g, " ").trim(),
      complete: chars.every((c) => hasGlyph(c) || !/[\p{L}\p{N}]/u.test(c)),
    };
  };
  const cleaned = clean(name);
  if (cleaned.complete && cleaned.text) return cleaned.text;
  return clean(username).text || cleaned.text || "?";
}

/** Shortens a text with an ellipsis until it is at most `maxWidth` wide. */
export function fitText(
  value: string,
  fontSize: number,
  maxWidth: number,
): string {
  const fits = (text: string) =>
    getFont().getAdvanceWidth(text, fontSize) <= maxWidth;
  if (fits(value)) return value;
  const chars = [...value];
  while (chars.length > 0 && !fits(`${chars.join("").trimEnd()}…`)) {
    chars.pop();
  }
  return `${chars.join("").trimEnd()}…`;
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function drawText(
  value: string,
  { x, y, size, maxWidth, color = "#fff", anchor = "middle" }: {
    x: number;
    y: number;
    size: number;
    maxWidth: number;
    color?: string;
    anchor?: "start" | "middle" | "end";
  },
): string {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}">${
    escapeXml(fitText(value, size, maxWidth))
  }</text>`;
}

/** Downloads an avatar as a data URI, or returns null if that fails. */
async function loadAvatar(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const base64 = Buffer.from(await res.arrayBuffer()).toString("base64");
    return `data:image/png;base64,${base64}`;
  } catch {
    return null;
  }
}

/** Draws a round avatar, or the first letter of the name without one. */
function drawAvatar(
  entry: ImageEntry,
  avatars: Map<ImageEntry, string | null>,
  x: number,
  y: number,
  r: number,
): string {
  const avatar = avatars.get(entry);
  const id = `avatar-${entry.rank}`;
  const content = avatar
    ? `<clipPath id="${id}"><circle cx="${x}" cy="${y}" r="${r}"/></clipPath>
       <image x="${x - r}" y="${y - r}" width="${2 * r}" height="${
      2 * r
    }" clip-path="url(#${id})" preserveAspectRatio="xMidYMid slice" href="${avatar}"/>`
    : drawText([...entry.name][0].toUpperCase(), {
      x,
      y: y + r * 0.36,
      size: r,
      maxWidth: 2 * r,
    });
  const ring = entry.rank <= 5
    ? `<circle cx="${x}" cy="${y}" r="${r + 3}" fill="none" stroke="${
      RING_COLORS[entry.rank] ?? COLOR.blue
    }" stroke-width="6"/>`
    : "";
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="#5b6070"/>${content}${ring}`;
}

/** Draws a rank in a small colored circle. */
function drawBadge(rank: number, x: number, y: number, r: number): string {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${
    RING_COLORS[rank] ?? COLOR.blue
  }"/>` + drawText(String(rank), {
    x,
    y: y + r * 0.42,
    size: r * 1.2,
    maxWidth: 2 * r,
    color: COLOR.dark,
  });
}

/** Builds the SVG. Names must already be drawable. */
function buildSvg(
  { champion, eliteFour, runnerUps, labels }: LeaderboardImage,
  avatars: Map<ImageEntry, string | null>,
): string {
  const center = WIDTH / 2;
  const parts: string[] = [];
  let y = 24;

  if (champion) {
    parts.push(
      drawText(labels.champion, {
        x: center,
        y: y + 30,
        size: 30,
        maxWidth: CONTENT_WIDTH,
        color: COLOR.gold,
      }),
      drawAvatar(champion, avatars, center, y + 132, 76),
      drawBadge(1, center + 58, y + 188, 24),
      drawText(champion.name, {
        x: center,
        y: y + 258,
        size: 36,
        maxWidth: CONTENT_WIDTH,
      }),
      drawText(labels.championScore, {
        x: center,
        y: y + 292,
        size: 22,
        maxWidth: CONTENT_WIDTH,
      }),
    );
    y += 316;
  }

  if (eliteFour.length > 0) {
    parts.push(drawText(labels.eliteFour, {
      x: center,
      y: y + 30,
      size: 26,
      maxWidth: CONTENT_WIDTH,
      color: COLOR.gold,
    }));
    y += 48;
    const cardWidth = (CONTENT_WIDTH - 3 * GAP) / 4;
    const total = eliteFour.length * (cardWidth + GAP) - GAP;
    eliteFour.forEach((entry, i) => {
      const left = (WIDTH - total) / 2 + i * (cardWidth + GAP);
      const x = left + cardWidth / 2;
      parts.push(
        `<rect x="${left}" y="${y}" width="${cardWidth}" height="184" rx="18" fill="#000" fill-opacity="0.24"/>`,
        drawAvatar(entry, avatars, x, y + 62, 42),
        drawBadge(entry.rank, x + 34, y + 92, 16),
        drawText(entry.name, {
          x,
          y: y + 138,
          size: 21,
          maxWidth: cardWidth - 20,
        }),
        drawText(String(entry.score), {
          x,
          y: y + 168,
          size: 24,
          maxWidth: cardWidth - 20,
        }),
      );
    });
    y += 184;
  }

  // The black band and the button of the Poké Ball.
  const band = y + 50;
  y = band + 48;

  const rows: string[] = [];
  if (runnerUps.length > 0) {
    rows.push(drawText(labels.runnerUps, {
      x: center,
      y: y + 26,
      size: 26,
      maxWidth: CONTENT_WIDTH,
      color: COLOR.dark,
    }));
    y += 46;
    const columns = runnerUps.length > MAX_SINGLE_COLUMN ? 2 : 1;
    const perColumn = Math.ceil(runnerUps.length / columns);
    const rowWidth = (CONTENT_WIDTH - (columns - 1) * GAP) / columns;
    runnerUps.forEach((entry, i) => {
      const left = PADDING + Math.floor(i / perColumn) * (rowWidth + GAP);
      const top = y + (i % perColumn) * 56;
      const score = String(entry.score);
      const scoreWidth = getFont().getAdvanceWidth(score, 22);
      const line = { y: top + 32, color: COLOR.dark };
      rows.push(
        `<rect x="${left}" y="${top}" width="${rowWidth}" height="48" rx="12" fill="${COLOR.row}"/>`,
        drawText(String(entry.rank), {
          ...line,
          x: left + 28,
          size: 20,
          maxWidth: 40,
        }),
        drawAvatar(entry, avatars, left + 72, top + 24, 18),
        drawText(entry.name, {
          ...line,
          x: left + 102,
          size: 20,
          maxWidth: rowWidth - 102 - scoreWidth - 32,
          anchor: "start",
        }),
        drawText(score, {
          ...line,
          x: left + rowWidth - 16,
          size: 22,
          maxWidth: rowWidth,
          anchor: "end",
        }),
      );
    });
    y += perColumn * 56 + 16;
  }
  const height = y;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" font-family="${FONT_FAMILY}" font-weight="700">
  <clipPath id="outline"><rect width="${WIDTH}" height="${height}" rx="36"/></clipPath>
  <g clip-path="url(#outline)">
    <rect width="${WIDTH}" height="${band}" fill="${COLOR.red}"/>
    <circle cx="${center}" cy="${band}" r="${
    WIDTH * 0.62
  }" fill="#fff" fill-opacity="0.07"/>
    <rect y="${band}" width="${WIDTH}" height="${
    height - band
  }" fill="${COLOR.light}"/>
    <rect y="${band - 8}" width="${WIDTH}" height="16" fill="${COLOR.dark}"/>
    <circle cx="${center}" cy="${band}" r="34" fill="${COLOR.dark}"/>
    <circle cx="${center}" cy="${band}" r="21" fill="#fff"/>
    <circle cx="${center}" cy="${band}" r="13" fill="#fff" stroke="${COLOR.dark}" stroke-width="2"/>
    ${parts.join("\n")}
    ${rows.join("\n")}
  </g>
</svg>`;
}

/**
 * Draws the leaderboard.
 *
 * Avatars that can't be loaded are replaced by the first letter of the name.
 *
 * @param image The entries and texts to draw.
 * @returns The PNG file.
 */
export async function renderLeaderboard(
  image: LeaderboardImage,
): Promise<Uint8Array> {
  const drawable = (entry: ImageEntry) => ({
    ...entry,
    name: drawableName(entry.name, entry.username),
  });
  const champion = image.champion && drawable(image.champion);
  const eliteFour = image.eliteFour.map(drawable);
  const runnerUps = image.runnerUps.map(drawable);

  // initWasm may only be called once.
  wasmReady ??= initWasm(wasm);
  const [avatars] = await Promise.all([
    Promise.all(
      [...(champion ? [champion] : []), ...eliteFour, ...runnerUps].map(
        async (entry) => [entry, await loadAvatar(entry.avatarUrl)] as const,
      ),
    ),
    wasmReady,
  ]);

  const svg = buildSvg(
    { ...image, champion, eliteFour, runnerUps },
    new Map(avatars),
  );
  const resvg = new Resvg(svg, {
    // Drawn larger, to stay sharp on high-density screens.
    fitTo: { mode: "zoom", value: 1.5 },
    font: { fontBuffers: [fontBytes], defaultFontFamily: FONT_FAMILY },
  });
  try {
    const rendered = resvg.render();
    try {
      return rendered.asPng();
    } finally {
      rendered.free();
    }
  } finally {
    // WebAssembly memory is not garbage collected.
    resvg.free();
  }
}

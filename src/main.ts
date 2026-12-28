/**
 * Starts the Discord bot, routes interactions to command handlers, and handles
 * the catch modal flow for active Pokemon encounters.
 */
import {
  ActionRowBuilder,
  Client,
  Events,
  GatewayIntentBits,
  GuildChannel,
  Interaction,
  MessageFlags,
  ModalBuilder,
  Partials,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import Commands from "./commands.ts";
import Language from "./language.ts";
import Util from "./util.ts";
import Database from "./data/postgres.ts";
import { syncCommands } from "./commandSync.ts";

const mySecret = Deno.env.has("TOKEN") ? Deno.env.get("TOKEN") : null; // Discord Token

const client = new Client({
  // The bot only uses slash commands, buttons and modals, which arrive as
  // interactions. Messages and reactions are never read, so the message
  // intents (including the privileged MessageContent intent) are not needed.
  intents: [GatewayIntentBits.Guilds],
  partials: [Partials.Channel, Partials.GuildMember],
}); // Discord Object

const db = new Database();

client.on(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}!`);
  // Registers the slash commands if Discord's copy differs, so a new version
  // brings its commands along without a manual step. Never throws.
  await syncCommands(readyClient.rest, readyClient.application.id);
});

client.on(Events.Error, (err) => {
  console.error("Discord client error:", err);
});

// Deno terminates the process on unhandled promise rejections. Log them
// instead so a single failed request cannot take the bot offline.
globalThis.addEventListener("unhandledrejection", (event) => {
  console.error("Unhandled promise rejection:", event.reason);
  event.preventDefault();
});

client.on(Events.InteractionCreate, async (interaction: Interaction) => {
  try {
    await handleInteraction(interaction);
  } catch (err) {
    console.error(
      `Error while handling interaction ${interaction.id}:`,
      err,
    );
    await reportInteractionError(interaction);
  }
});

/**
 * Tells the user that their interaction failed, without throwing if Discord
 * rejects the message (e.g. because the interaction already expired).
 *
 * @param interaction The interaction that failed.
 */
async function reportInteractionError(interaction: Interaction) {
  if (!interaction.isRepliable()) return;
  try {
    const lang = interaction.guildId
      ? await Language.getLanguage(interaction.guildId, db)
      : await Language.getLanguageByCode();
    const payload = {
      embeds: [
        Util.returnEmbed(
          lang.obj["unexpected_error_title"],
          lang.obj["unexpected_error_description"],
          lang,
        ).embed,
      ],
      flags: MessageFlags.Ephemeral as const,
    };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  } catch (err) {
    console.error("Could not report interaction error to the user:", err);
  }
}

/**
 * Routes an interaction to the matching command or component handler.
 *
 * @param interaction The incoming Discord interaction.
 */
async function handleInteraction(interaction: Interaction) {
  if (
    interaction.isChatInputCommand() && interaction.commandName === "my-data"
  ) {
    // Users can always reach their own data: the command also works in direct
    // messages and ignores the channel allowlist. Its replies are ephemeral.
    await Commands.myData(interaction, db);
    return;
  }
  if (!interaction.guild?.available) {
    console.warn(
      "Guild not available: interaction.guild.available is either null or false",
    );
    return;
  }
  if (!interaction.guildId) {
    console.warn("Internal Server Error: interaction.guildId is null");
    return;
  }
  if (interaction.isChatInputCommand()) {
    if (interaction.channel) {
      // If no channel allowlist exists for this guild, every channel remains usable.
      if (
        (await db.isAllowedChannel(interaction.channel as GuildChannel)) ||
        !(await db.isAnyAllowedChannel(interaction.guildId))
      ) {
        switch (interaction.commandName) {
          case "help":
            await Commands.help(interaction, db);
            break;
          case "settings":
            await Commands.settings(interaction, db);
            break;
          case "leaderboard":
            await Commands.leaderboard(interaction, db);
            break;
          case "score":
            await Commands.score(interaction, db);
            break;
          case "explore":
            await Commands.explore(interaction, db);
            break;
          case "lightning":
            await Commands.lightning(interaction, db);
            break;
          case "reveal":
            await Commands.reveal(interaction, db);
            break;
          case "mod":
            await Commands.mod(interaction, db);
            break;
        }
      } else {
        const lang = await Language.getLanguage(interaction.guildId, db);
        await interaction.reply({
          embeds: [
            Util.returnEmbed(
              lang.obj["channel_forbidden_error_title"],
              lang.obj["channel_forbidden_error_description"],
              lang,
            ).embed,
          ],
          flags: MessageFlags.Ephemeral,
        });
      }
    } else {
      await interaction.reply({
        content:
          "interactionCreate -> interaction.channel is either null or undefined",
        flags: MessageFlags.Ephemeral,
      });
    }
  } else if (interaction.isButton()) {
    if (interaction.customId == "catchBtn") {
      const lang = await Language.getLanguage(interaction.guildId, db);
      // Discord buttons cannot collect free-form text directly, so the catch
      // button opens a modal and waits for the same user to submit it.
      const modal = new ModalBuilder()
        .setTitle(lang.obj["catch_this_pokemon"])
        .setCustomId(`catchModal-${interaction.id}`)
        .setComponents(
          new ActionRowBuilder<TextInputBuilder>().setComponents(
            new TextInputBuilder()
              .setCustomId("guess")
              .setLabel(lang.obj["catch_pokemon_name"])
              .setMaxLength(100)
              .setMinLength(1)
              .setPlaceholder(lang.obj["catch_pokemon_name"])
              .setStyle(TextInputStyle.Short),
          ),
        );
      await interaction.showModal(modal);
      const submitted = await interaction
        .awaitModalSubmit({
          filter: (i) =>
            i.customId == `catchModal-${interaction.id}` &&
            i.user.id == interaction.user.id,
          time: 60000,
        })
        .catch((err) => {
          // Closing the modal without submitting it is normal and just ends
          // in a collector timeout; only log unexpected failures.
          if (err?.code !== "InteractionCollectorError") console.error(err);
        });
      if (submitted) {
        if (await Commands.catchModalSubmitted(interaction, submitted, db)) {
          await interaction.editReply({
            //embeds: interaction.message.embeds,
            components: [],
          });
        }
      }
    }
  }
}

if (import.meta.main) {
  // Bot Login
  if (!mySecret) {
    console.error(
      "TOKEN not found! You must setup the Discord TOKEN as per the README file before running this bot.",
    );
    Deno.exit(1);
  }
  try {
    // Make sure the database is reachable and its tables exist before the
    // bot starts accepting interactions.
    await db.connect();
    await db.prepareDb();
    console.log("Database ready");
    await client.login(mySecret);
  } catch (err) {
    // Exit non-zero so Docker and other process managers see the failure;
    // otherwise the unhandledrejection guard above would swallow it.
    console.error("Startup failed:", err);
    Deno.exit(1);
  }
}

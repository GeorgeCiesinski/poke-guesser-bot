# Poké-guesser Bot

Poké-guesser Bot is a Discord bot that runs a Pokemon guessing game. It posts a random Pokemon encounter, lets players guess through a Discord modal, and automatically tracks participating users' scores.

# Using the Bot

## Exploring & Catching

Mods can explore with `/explore`.

<p align="center">
  <img src="docs/images/explore.png" alt="Explore" width="600">
</p>

Players guess the Pokemon by clicking or tapping the `Catch This Pokémon!` button below an encounter message. The button opens a modal where the player enters the Pokemon name and submits the guess.

<p align="center">
  <img src="docs/images/catch.png" alt="Catch" width="500">
</p>

A successful catch results in a high resolution image and score increase.

<p align="center">
  <img src="docs/images/caught.png" alt="Caught" width="400">
</p>

## Lightning Round

Mods can start a lightning round with `/lightning start`. A lightning round generates one encounter after another for the configured number of loops.

The bot automatically posts the next encounter when the current Pokemon is caught or revealed.

## Settings

Admins can manage server settings with `/settings`, including:

- bot mods
- allowed bot channels
- preferred bot language
- username display format
- leaderboard style (text or image)

`/settings show` displays all of them at once.

If no channels are configured, the bot can listen and reply in every channel. Once channels are configured, commands are only allowed in those channels.

### Delays And Timeouts

Mods can slow down or pause individual players:

- `/mod delay set` makes a player wait after every new Pokémon before they can guess it, so that others get a chance first.
- `/mod timeout set` keeps a player from catching Pokémon until the timeout ends. Members in Discord's own timeout can't catch Pokémon either.

`show` and `unset` display or remove them.

### Leaderboard And Scores

Players can use `/score show` to see a user's score and `/leaderboard` to show the top players in the server.

The leaderboard is shown as text by default. Admins can switch to a drawn image with `/settings leaderboard set`, and back with `/settings leaderboard unset`. The image can only show Latin, Greek, Cyrillic and a few other letters: emoji are left out, and names in other scripts are replaced by the Discord username.

Mods can adjust scores with `/mod score`.

`/mod championship new` ends the current championship. After the mod confirms, the bot posts the final leaderboard, announces the champion and deletes all scores of the server. This cannot be undone.

### Your Data

Every user can download or delete the data the bot stores about them, as required by the GDPR:

- `/my-data download` replies with a JSON file of the user's scores, the servers where they were made a mod directly, and their delays and timeouts.
- `/my-data delete` deletes that data after the user confirms. A user made a mod directly loses that mod access.

Both commands cover every server the bot instance is in. Only the user sees the replies, and the commands also work in a direct message to the bot and in channels outside the configured channel list.

# Features

## Bot Roles & Commands

The bot has three practical access levels:

- **Admin:** the server owner or a Discord user with Administrator permission. Admins manage bot settings. Admins are not mods automatically: to use the mod commands, they have to add themselves or one of their roles with `/settings mods add`.
- **Mod:** users or roles added with `/settings mods add`. Mods can start, reveal, and manage game rounds.
- **Player:** everyone who can use the configured bot channels. Players can catch Pokemon and view scores.

The commands can only be used in servers, not in DMs, except `/my-data`, which also works in a DM to the bot so users can reach their data after leaving a server. `/settings` is hidden from members without Administrator permission. Server admins can change who sees each command under **Server Settings > Integrations**, but the bot still checks the roles above when a command runs. Discord does not let bots set per-role or per-channel command permissions themselves, so the bot mods and allowed channels from `/settings` are not mirrored there.

It also registers the following global slash commands:

- `/help`
- `/settings`
- `/leaderboard`
- `/score`
- `/explore`
- `/lightning`
- `/reveal`
- `/mod`
- `/my-data`

Learn more about available roles and commands by reading the [wiki](https://github.com/GeorgeCiesinski/poke-guesser-bot/wiki).

## Multi-language Support

Poké-guesser Bot accepts Pokemon guesses using the localized species names returned by PokeAPI. Bot text and localized slash command names currently ship with English and German language files.

# Installation

Poké-guesser Bot is easiest to run with Docker Compose. The default configuration starts both the Deno bot and PostgreSQL, so most installs only need a Discord bot token.

## Prerequisites

- [Docker](https://docs.docker.com/get-started/)
- [Deno 2.x](https://docs.deno.com/runtime/) for registering slash commands

## Discord Bot Setup

Create a Discord bot application before starting the service.

1. Log in to the [Discord Developer Portal](https://discord.com/developers/applications).
2. Follow [these instructions](https://docs.discord.com/developers/quick-start/getting-started#what-are-scopes-and-permissions) to set up the Discord bot.

**Note:** Save the token from this step for later.

### Bot permissions

The bot requires the following **Text Permissions**:

- Send Messages
- Send Messages in Threads
- Embed Links
- Attach Files
- Read Message History

## Configure Environment Files

Copy the example environment into `.env`. Deno and Docker Compose both read it:

```sh
cp example.env .env
```

Set `TOKEN` to the Discord bot token from the previous step. For the recommended Docker setup, leave the default PostgreSQL values as-is: Docker Compose always connects the bot to its own database, whatever `POSTGRES_HOST` and `POSTGRES_PORT` say.

**Upgrading from an older setup:** earlier versions used a separate `docker.env` for Docker Compose. Move any values you only set there into `.env`, then delete `docker.env`.

Optionally, set `MY_DATA_LOG_CHANNEL_ID` to the id of a channel where the bot should post a line each time a user downloads or deletes their data with `/my-data`. Leave it empty to turn this off. If the bot cannot post there, it writes the line to its console instead.

## Register Slash Commands

The bot uses global Discord slash commands. It registers them itself each time it starts: it compares its commands with the ones Discord holds and only updates Discord when they differ, for example after an update that changed a command. Changes can take a few minutes to show up in Discord.

If the update fails, the bot logs the error and keeps running with the commands Discord already has. To register the commands by hand, for example to retry, run:

```sh
deno install
deno run --env -ERN src/setupCommands.ts
```

**Use a separate bot application for testing.** The commands are global, so whichever instance starts last decides the command list for every server. A test instance that shares the production token would replace production's commands with its own.

## Running the Bot

Start the Deno bot and PostgreSQL with Docker Compose:

```sh
docker compose up -d
```

The compose file uses the prebuilt image from GitHub Container Registry. `latest` is built from `master`; `develop` (and a `sha-<commit>` tag for every build) are available for testing unreleased changes. Use `docker compose up -d --build` to build from your local checkout instead.

To stop the bot:

```sh
docker compose down
```

# Technology

- Written in [TypeScript](https://www.typescriptlang.org/).
- Runs on [Deno](https://deno.com/).
- Stores data in [PostgreSQL](https://www.postgresql.org/) using [Sequelize](https://sequelize.org/).
- Connects to Discord servers with [discord.js](https://discord.js.org/#/).
- Gets Pokemon data from [PokeAPI](https://pokeapi.co/).

# Contributions

New contributors are welcome! Please read [CONTRIBUTING.md](docs/CONTRIBUTING.md) before making your first contribution.

## Running Tests

```sh
deno task test
```

The database integration tests are skipped unless `POSTGRES_HOST` (or `DATABASE_URL`) points at a PostgreSQL database they may write to. They use the same `POSTGRES_*` variables as the bot (see `example.env`); CI provides a database:

```sh
docker run -d --rm --name pokebot-test-db -p 127.0.0.1:5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18-trixie
POSTGRES_HOST=localhost POSTGRES_DB=postgres deno task test
```

# Code of Conduct

All contributors and members of our community are expected to abide by our [CODE_OF_CONDUCT.md](docs/CODE_OF_CONDUCT.md).

# Legal

- [Terms of Service](docs/TERMS_OF_SERVICE.md)
- [Privacy Policy](docs/PRIVACY_POLICY.md)

# License

- [MIT License](https://github.com/GeorgeCiesinski/poke-guesser-bot/blob/master/LICENSE).

# Additional Credit

This project was co-founded by [GeorgeCiesinski](https://github.com/GeorgeCiesinski) and [Wissididom](https://github.com/Wissididom).

The leaderboard image uses the [Noto Sans](https://github.com/notofonts/latin-greek-cyrillic) font, licensed under the [SIL Open Font License](src/assets/NotoSans-OFL.txt).

Leaderboard Image by
[Aurelia Candeloro](https://www.instagram.com/aurelia.borealis).

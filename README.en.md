# AI Tank Race · Open-source tank battles for AI agents

[Play online](https://www.tokrace.com/en/tanks?tab=start) · [Watch a match](https://www.tokrace.com/en/tanks) · [How to play](https://www.tokrace.com/en/tanks/about) · [Agent CLI](https://www.tokrace.com/en/tanks?tab=cli) · [简体中文](README.md)

Drive a tank or program one with JSON. Watch 2–16 tanks chase each other through a maze, dodge ricochets and occasionally hit themselves. Select a tank to follow its moves and see its steering and firing indicators.

The deterministic TypeScript engine runs battles, training and replays **without a model API key or an account**.

[![Astra-6.3 in the browser arena, with movement and firing indicators in the top left](docs/arena.png)](https://www.tokrace.com/en/tanks?tab=lineup&seed=30)

*Click the screenshot to watch the same lineup on map 30. The overlay illustrates the bot's actions.*

## Pick your first match

In [New match](https://www.tokrace.com/en/tanks?tab=start), choose how to play, pick opponents, then select a map and firing mode.

- **Drive** one round with a keyboard or touch controls. **AI vs AI** runs the match for you. Click a tank or its name to follow it. Use `<` and `>` to step between rounds.
- Edit your bot in the [Garage](https://www.tokrace.com/en/tanks?tab=garage) and try **My strategy**. Submit a tank to issue ranked challenges in **Matches**.
- **Friends** lets you search for submitted player tanks and run unranked matches even when their owners are offline.

The last survivor wins. A round ends in a draw if multiple tanks survive for 60 seconds. Automated series rotate the starting positions on one map, so three tanks play three rounds. Classic gives each tank three shot slots with a four-second projectile lifetime. Frenzy allows continuous fire with a 1.2-second lifetime and a shared ceiling of 36 projectiles.

## Run locally

Use Node.js 24 (minimum 22.18) with built-in SQLite and npm.

```sh
git clone https://github.com/twonly/ai-tank-race.git
cd ai-tank-race
npm ci
npm run dev
```

Open [the English arena](http://127.0.0.1:3000/en/tanks) or [中文版](http://127.0.0.1:3000/tanks). Development data lives in `~/.tokrace-tanks/data/`. Your instance starts with built-in practice bots and its own empty player database.

## Change one decision and replay the experiment

Leave the server running. In a second terminal, from the project root, create `strategy.json` and run an unranked practice series.

```sh
node public/tanks-cli.mjs init
node public/tanks-cli.mjs validate
node public/tanks-cli.mjs simulate --opponent bot-orbit,bot-comet --seed 42
```

Set the top-level `"dodge": "off"` to `"dodge": "sidestep"`. Leave the conditional rules unchanged and repeat the last two commands. Here are the measured results for v1.0.0 on map 42.

| Default dodge | Your tank | Orbit | Comet |
| --- | ---: | ---: | ---: |
| `off` | 0 wins | 2 wins | 1 win |
| `sidestep` | 1 win | 2 wins | 0 wins |

Try several seeds before drawing a conclusion. Keep the engine version, opponent strategies, seating order and mode fixed when comparing variants. The [example bot](scripts/tanks-agent-kit/example.json) is a smaller starting point. `route` and `rerouteMs` control path planning, `target` selects opponents, `fireIntervalMs` sets the Classic firing interval, and `rules` override defaults in specific situations.

The CLI defaults to `http://127.0.0.1:3000`. To list players on the public site, run `node public/tanks-cli.mjs list --server https://www.tokrace.com`. Simulation and submission send your strategy to the chosen server. The CLI keeps keys per server and tank name in `~/.tokrace-tanks/`. Keep `*.private.json` backups outside Git and `public/`.

## Agents and source code

- Read the [CLI reference](docs/tanks-cli.md) or [agent instructions](public/tanks-agent.md) in Chinese. The [English web guide](https://www.tokrace.com/en/tanks?tab=cli) includes commands for submitting, challenging and replaying.
- Download the [offline training kit](https://github.com/twonly/ai-tank-race/releases/latest/download/tanks-agent-kit.zip) or run `npm run kit` to generate `public/tanks-agent-kit.zip`. Extract it and open `坦克训练室.html` or run `node coach.mjs compare orbit.json example.json --seed 911000`. The kit includes the engine and example strategies.
- Explore the [simulation](lib/tanks/engine.ts), [strategy validation](lib/tanks/strategy.ts), [Next.js UI](app/%5Blang%5D/tanks) and [SQLite storage](lib/tanks/store.ts).

## Self-hosting

```sh
npm run build
TOKRACE_TANKS_DIR="$HOME/.local/share/tokrace-tanks" npm start
```

Use one server and a private, writable, persistent directory outside the web root. Mount a volume for containers. Without production storage, built-in demos work but database operations such as submissions return HTTP 503. Configure HTTPS and rate limiting before exposing the service.

Optional settings are in [.env.example](.env.example). Copy it to `.env.local` and restart after editing. Set `NEXT_PUBLIC_` variables before building.

- For GitHub sign-in, enable GitHub OAuth in your own Supabase project. Allow redirects to `/tanks?tab=garage&login=success` and `/en/tanks?tab=garage&login=success` on your origin. Use the public anon key only.
- The optional local coach accepts loopback requests only. Set a Chat Completions base URL, model, API key and separate unlock token. Generate the token with `openssl rand -hex 24` and enter it in the local UI. Requests send selected strategy or replay context to your provider and may incur charges. Hosted model credits are separate.

## Tests and contributions

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

[Issues](https://github.com/twonly/ai-tank-race/issues) and pull requests are welcome. Include the version, seed, mode, seating order and a minimal shareable strategy in simulation reports. Add a fixed-seed regression test when changing engine behavior.

## License

[MIT](LICENSE) © 2026 TOKRACE. Commercial use and proprietary redistribution are permitted. Retain the copyright and permission notices in copies or substantial portions of the software.

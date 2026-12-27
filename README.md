# Aetherisle

A quiet island you can walk around. Three villages sit by a stream, joined by roads and a bridge, with tall grass, wildflowers and old trees. There is no goal and no map. Just the island.

Play it in a browser on Android or iPhone, or on desktop: https://aetherisle-wa6306.freebuff.site

## Controls

- Phone: drag on the left side to walk, drag on the right side to look.
- Desktop: WASD or arrow keys to walk, mouse to look, Shift to hurry.

## Quality

Use the Low, Medium, High and Auto chips in the corner, or open the link with `?quality=high`.

## Run locally

```sh
bun install
bun run dev
```

Open the URL printed by Vite. The server binds to `0.0.0.0` so it also works in a Freebuff Cloud preview.

## Build and publish

```sh
bun run build
bun run preview
```

The build produces `dist/`. When publishing on Freebuff Sites, use `sites_deploy` with `deploy.json`. Its tiny `worker/index.js` serves the built assets through the platform's `ASSETS` binding. No integrations or secrets are required. Other static hosts can serve `dist/` directly.

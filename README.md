# Ring Road (working title)

Third-person open-world action-driving game for desktop browsers.
Current state: **Milestone 0**, a night street for testing the renderer and measuring frame rate.

## Run it

Needs Node 22.18 or newer.

```
npm install
npm run dev
```

Open the address it prints. `npm test` runs the simulation tests and `npm run build` makes the production build.

| Key | Action |
|---|---|
| Drag | Look around |
| Space | Throw the crates |
| F3 (Fn+F3 on most Macs) | FPS, draw calls, triangles |
| H | Hide the panel |

Address options: `?q=low`, `?q=medium` or `?q=high` sets the preset, `?webgl` forces the WebGL2 fallback, `?stats` opens the F3 panel.

## Deploy to Render

`render.yaml` holds all the settings.

1. Go to https://dashboard.render.com and click **New**, then **Blueprint**.
2. Pick the `ring-road-game-build-plan` repository. If it isn't listed, follow the GitHub link on that page to give Render access to it.
3. Leave the branch as `main`, enter any Blueprint name, and click **Deploy Blueprint**.
4. When the `ring-road` static site shows **Live**, open its `onrender.com` address.

After that, every push to `main` redeploys by itself.

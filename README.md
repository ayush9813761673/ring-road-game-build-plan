# Ring Road (working title)

Third-person open-world action-driving game for desktop and phone browsers.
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

On a phone, use the **Stats**, **Menu** and **Throw crates** buttons, and turn it sideways for the full view.

Address options: `?q=mobile`, `?q=low`, `?q=medium` or `?q=high` sets the preset, `?webgl` forces the WebGL2 fallback, `?stats` opens the F3 panel.

## Live site

https://ring-road-830i.onrender.com

All settings are in `render.yaml`, managed by the `ring-road` Blueprint in the
[Render dashboard](https://dashboard.render.com). Pushes to `main` deploy by themselves only when Render's GitHub
connection has access to this repository. Otherwise, open the `ring-road-830i` site there and click **Manual Deploy**.

To set up another copy: click **New**, then **Blueprint**, pick this repository, and deploy it.

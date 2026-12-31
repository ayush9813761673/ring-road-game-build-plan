# Ring Road (working title)

Third-person open-world action-driving game for desktop and phone browsers.
Current state: **Milestone 1**, one city block and one car, at night in the rain.

## Run it

Needs Node 22.18 or newer.

```
npm install
npm run dev
```

Open the address it prints. `npm test` runs the simulation tests and `npm run build` makes the production build.

| Action | Keyboard | Gamepad | Phone |
|---|---|---|---|
| Accelerate, brake and reverse | W, S or arrows | Triggers | Gas, Brake |
| Steer | A, D or arrows | Left stick | Drag on the left side |
| Handbrake (slide) | Space | A or right bumper | Slide |
| Look around, look back | Drag, C | Right stick, press it | Drag the view |
| Back on the road | R | Y | Reset |
| Horn | H | Press left stick | Horn |
| Tune the car | T | | Menu, Tune the car |
| Menu, pause | Esc | Start | Menu |
| FPS, draw calls, triangles | F3 (Fn+F3 on most Macs) | | Menu, Show stats |

On a phone, turn it sideways for the full view. **Copy tuning** in the tuning panel copies the numbers, ready to
save in `src/data/vehicles.ts`.

Address options: `?q=mobile`, `?q=low`, `?q=medium` or `?q=high` sets the preset, `?webgl` forces the WebGL2 fallback, `?stats` opens the F3 panel,
`?auto` lets the car drive itself.

## Live site

https://ring-road-830i.onrender.com

All settings are in `render.yaml`, managed by the `ring-road` Blueprint in the
[Render dashboard](https://dashboard.render.com). Pushes to `main` deploy by themselves only when Render's GitHub
connection has access to this repository. Otherwise, open the `ring-road-830i` site there and click **Manual Deploy**.

To set up another copy: click **New**, then **Blueprint**, pick this repository, and deploy it.

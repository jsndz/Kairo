# Kairo editor client

Start Go and MinIO using the [repository setup](../README.md), then run `npm ci` and `npm run dev` here.

Import video, audio, or images. Click or drag an asset onto a track to add it to the timeline. Imported images start at five seconds and use video tracks. Select a clip to change its track, trim it, adjust volume/color/keyframes, or add transitions. Drag clips to move them and use the ruler to seek. Use **S** to split, **Delete** to remove, **Ctrl/Cmd+Z** to undo, and **Ctrl/Cmd+Shift+Z** to redo. Higher video tracks appear in front, and clip edges may touch on the same track.

Files preview from the browser cache while uploads run in the background. Use **Retry** after an interrupted transfer. A clip without a playable source remains on the timeline; select it to relink the media. **Download** exports a JSON description of the current edit, and **Export Video** renders MP4 either on the server or locally in the browser using CPU-only 2D Canvas compositing and WebCodecs software encoding inside a Web Worker.

## Scripts

- `npm run dev` — Start Vite dev server (proxies `/api` to the Go backend)
- `npm run lint` — Run `oxlint`
- `npm test` — Run unit tests and engine benchmarks (`node --test tests/*.test.mjs`)
- `npm run build` — Typecheck (`tsc -b`) and build code-split production bundles

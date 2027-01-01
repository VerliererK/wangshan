# AGENTS.md — 望山 (Wangshan)

Taiwan AR Peak Finder PWA focused on live camera peak identification, EXIF-GPS photo import, low battery consumption, and clean zero-HUD Instagram export (`9:16`, `4:5`, `1:1`, `16:9`, `original`).

## Working Agreements

- **Atomic commits**: Keep commits focused and independently revertible (`feat(...)`, `fix(...)`, `chore(...)`).
- **Battery & performance**: Keep the live AR render loop in `requestAnimationFrame` with dirty-checks and zero per-frame React state churn; pause camera/GPS when hidden or inside Freeze Studio.
- **License hygiene**: Project is MIT. Only commit/merge data from permissive sources (MIT, Public Domain, ODbL OSM); avoid CC BY-NC-SA datasets.
- **Build & lint**: Run `npm run build && npm run lint` before pushing.

## Known Pitfalls (Do Not Re-Introduce)

1. **Never rely on `CanvasRenderingContext2D.getImageData()` to decode Terrarium DEM tiles**
   - Mobile/Safari canvas anti-fingerprinting perturbs pixel channels by ±1, turning into **±256m vertical spikes** in Terrarium RGB elevation math.
   - Keep bit-exact PNG decoding (`src/lib/png.ts`) as the primary path.

2. **Never trust unverified peak coordinates blindly**
   - Curated lists frequently contain 300m–10km drift or unofficial names.
   - Keep `scripts/fetch-taiwan-peaks.mjs` snapping curated 百岳/小百岳 to surveyed OSM peak nodes (with proper `Accept` / `User-Agent` headers and Overpass mirrors).

3. **Keep near-field DEM sampling, despiking, and occlusion aligned**
   - Popular Taiwan spots sit 200–350m from iconic summits (e.g. 松雪樓 → 合歡尖山, 七星山主峰 → 東峰). Keep near-band sampling starting near `120m` (`z=13`) and keep occlusion strictly in front of each peak (cumulative shells with margin) so peaks neither self-occlude nor poke through close slopes.
   - Do not over-despike steep natural spires (e.g. 玉山東峰, 拇指山, 大塔山); only clamp isolated 1-pixel anomalies.

4. **Use rotated bounds for `-45°` capsule labels**
   - Screen-aligned bounding boxes waste ~85% empty space on diagonal capsules and crowd out adjacent peaks (e.g. 玉山群峰). Keep collision checks in the rotated `(u, v)` basis.

5. **Prevent mobile horizontal scroll & iOS input auto-zoom**
   - Keep bottom sheets `overflow-x: hidden`, use `min-width: 0` / `minmax(0, 1fr)` on form rows, and keep `<input>` `font-size >= 16px` so iOS Safari never auto-zooms or pans horizontally on focus.

6. **Verify live deployments properly**
   - Because `vite-plugin-pwa` uses `autoUpdate`, reload once ~2s after opening a newly deployed build so the updated Service Worker activates.
   - For terrain/label/UI changes, visually verify multiple viewpoints & directions and check narrow mobile widths (`~375px`).

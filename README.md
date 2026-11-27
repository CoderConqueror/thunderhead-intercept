# Thunderhead Intercept

Fly a rotary-engined biplane through a thunderstorm and cripple the colossal airship **Leviathan** by disabling its six engine cars, section by section (aft, midship, forward), while its gun nests and searchlights hunt you.

The game uses **Three.js 0.186.0** for procedural 3D geometry, canvas-painted textures, and storm shaders. The **Web Audio API** synthesises the soundscape. **Vite** bundles the game into a static site that can be served offline.

## Run locally

Use Node.js 22 and a browser with WebGL 2 support.

```bash
npm ci
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run preview    # serve dist/ at http://localhost:4173
```

Serve the production entry point, `dist/index.html`, over HTTP.

## GitHub Pages

In **Settings → Pages**, select **GitHub Actions** as the publishing source. The workflow builds and deploys `dist/` on every push to `main`. Vite generates relative asset URLs so the same build works under the repository path.

## Controls

| Action | Keyboard / mouse | Touch / pointer | Gamepad |
|---|---|---|---|
| Pitch (stick convention: forward = nose down) | `W` / `S` or arrows | on-screen stick | left stick |
| Roll | `A` / `D` or arrows | on-screen stick | left stick |
| Rudder | `Q` / `E` | – | bumpers |
| Throttle | `Shift` / `F` (also `R`) | THR + / THR − | d-pad, LT |
| Fire twin guns | `Space` or left click | FIRE | RT / A |
| Track current target | hold `T` | – | – |
| Camera: chase / cockpit / cinematic | `C` | – | – |
| Free look / zoom | right-drag / wheel | – | right stick |
| Inspect (orbit) mode, switch subject | `O`, then `Z` | – | – |
| Mouse steering, assist, mute, pause | `M`, `L`, `N`, `Esc` | menu toggles | – |

**Flight envelope & instruments.** By default the biplane is held inside a realistic envelope: bank is limited to about 70° and nose attitude to roughly +50° / −45°, so it cannot loop or fly inverted, and roll/pitch rates are sized for a light WW1-era scout (~90°/s roll). Tick *Unrestricted aerobatics* in the menu to lift the limits. The bottom-right artificial horizon shows bank (red marks = limits), pitch ladder and climb rate; the heading tape at the top carries an orange bug pointing at the current target. *Horizon-steady chase camera* (on by default) keeps the view mostly level while the aircraft banks.

**Mission loop.** Only the highlighted section's engine cars have their radiator shutters open (glowing orange). Fire into armoured cars and the rounds ricochet. Each engine takes about 45 hits. Gun nests can be shot out too (optional). Your airframe recovers when you break off beyond about 1 km. If you're shot down, **Relaunch** keeps every engine you have already destroyed. After the sixth engine falls, a finale plays and the mission stats appear.

## Test / inspection URL parameters

`?autostart` skip the title · `?autopilot` the AI flies and fights the mission · `?god` invulnerable · `?section=N` start with N sections already disabled · `?timescale=K` faster simulation · `?t=S` pre-simulate S seconds · `?seed=N` deterministic randomness · `?cam=cockpit|cinematic` · `?quality=low|high` · `?touch=1` force touch controls.
`window.__game` exposes state for automated checks. `__game.inspect(localTarget, localFrom)` freezes the sim and frames a point on the airship.

## Project layout

- `src/zeppelin/`: airship hull (sagging fabric panels with GPU flutter), fins, control car, engine cars with louvres and props, gun nests, searchlights, painted skin
- `src/plane/`: biplane model, arcade flight model and autopilot
- `src/world/`: sky, ocean swell, instanced billboard clouds, GPU rain, lightning
- `src/fx/`: particles (smoke/fire), debris, ribbon tracers
- `src/game/game.js`: mission state machine, ballistics, enemy gunnery, camera rig
- `src/ui/`: HUD, menus, input (keyboard / mouse / gamepad / touch); `src/audio/`: synthesised soundscape

See `REFERENCE_NOTES.md` for design references and approximations.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { env } from './core/env.js';
import { puffAtlas, radialTexture, mulberry32 } from './core/utils.js';
import { createSky } from './world/sky.js';
import { createOcean } from './world/ocean.js';
import { createClouds } from './world/clouds.js';
import { createRain } from './world/rain.js';
import { Lightning } from './world/lightning.js';
import { RibbonBatch } from './fx/ribbons.js';
import { ParticleSystem, Debris } from './fx/particles.js';
import { Zeppelin } from './zeppelin/zeppelin.js';
import { createBiplane } from './plane/biplane.js';
import { FlightModel, Autopilot } from './plane/flight.js';
import { StormAudio } from './audio/audio.js';
import { Input } from './ui/input.js';
import { HUD } from './ui/hud.js';
import { Game } from './game/game.js';
import './style.css';

// ------------------------------------------------------------------ params & quality
const q = new URLSearchParams(location.search);
const params = {
  autostart: q.has('autostart'),
  autopilot: q.has('autopilot'),
  god: q.has('god'),
  section: Number(q.get('section') || 0),
  cam: q.get('cam') || 'chase',
  t: Number(q.get('t') || 0),
  timescale: Number(q.get('timescale') || 1),
  seed: Number(q.get('seed') || 0),
  touch: q.get('touch'),
  quality: q.get('quality'),
};

const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
const gl = renderer.getContext();
const dbg = gl.getExtension('WEBGL_debug_renderer_info');
const gpuName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
const software = /swiftshader|llvmpipe|software/i.test(gpuName);
const quality = params.quality || (software ? 'low' : 'high');
renderer.setPixelRatio(Math.min(devicePixelRatio, quality === 'high' ? 2 : 1));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
app.appendChild(renderer.domElement);

if (params.seed) Math.random = mulberry32(params.seed); // deterministic test runs

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(env.uFogColor.value, env.uFogDensity.value);
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.6, 30000);

// ------------------------------------------------------------------ world
const sky = createSky();
scene.add(sky.mesh);
{
  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const s2 = createSky();
  envScene.add(s2.mesh);
  envScene.add(new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2).translate(0, -200, 0), new THREE.MeshBasicMaterial({ color: '#1a2326' })));
  scene.environment = pm.fromScene(envScene, 0, 1, 30000).texture;
  pm.dispose();
}
const hemi = new THREE.HemisphereLight('#9aa7b4', '#28312f', 1.6);
scene.add(hemi);
const key = new THREE.DirectionalLight('#d4dce4', 1.7);
key.position.set(600, 1000, -800);
scene.add(key);
const fill = new THREE.DirectionalLight('#6f7f91', 0.6);
fill.position.set(-700, 200, 600);
scene.add(fill);
const flashLight = new THREE.DirectionalLight('#c9d4ff', 0);
scene.add(flashLight, flashLight.target);
const explosionLights = [0, 1, 2].map(() => {
  const l = new THREE.PointLight('#ff9a40', 0, 600, 1.2);
  l.userData = { life: 0, max: 1, peak: 0 };
  scene.add(l);
  return l;
});

const ocean = createOcean();
scene.add(ocean.mesh);
const atlas = puffAtlas(7, quality === 'high' ? 256 : 128);
const clouds = createClouds(atlas, { density: quality === 'high' ? 1 : 0.6 });
scene.add(clouds.mesh);
const rain = createRain(quality === 'high' ? 6000 : 3000);
scene.add(rain.mesh);
const boltRibbons = new RibbonBatch(4000, { fog: 0.15 });
scene.add(boltRibbons.mesh);
const tracers = new RibbonBatch(1500, { fog: 1 });
scene.add(tracers.mesh);
const glow = radialTexture(128, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,255,255,0.55)'], [1, 'rgba(255,255,255,0)']]);
const fx = {
  smoke: new ParticleSystem({ max: quality === 'high' ? 5000 : 2500, texture: atlas, atlas: true }),
  fire: new ParticleSystem({ max: 3000, texture: glow, additive: true }),
  debris: new Debris(),
  tracers,
};
scene.add(fx.smoke.points, fx.fire.points, fx.debris.mesh);

const zep = new Zeppelin({ seed: 13, quality });
scene.add(zep.group);
const plane = createBiplane();
scene.add(plane.root);

const audio = new StormAudio();
const input = new Input(renderer.domElement);
const hud = new HUD(app);
hud.buildSections(zep.sections);
hud.setVisible(false);

const lightning = new Lightning({
  ribbons: boltRibbons,
  light: flashLight,
  rnd: Math.random,
  onThunder: (p) => {
    audio.thunder(p);
    game.shake = Math.max(game.shake, p * 0.25);
  },
});

const game = new Game({
  renderer, scene, camera, zep, plane, fm: new FlightModel(), autopilot: new Autopilot(),
  fx, audio, hud, input, lightning, rain, params, lights: explosionLights,
});

// ------------------------------------------------------------------ post-processing
let composer = null;
if (quality === 'high') {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.6, 0.82));
  composer.addPass(new OutputPass());
}

// ------------------------------------------------------------------ photo / orbit mode
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enabled = false;
orbit.enableDamping = true;
let photo = null;
function togglePhoto() {
  if (photo) {
    orbit.enabled = false;
    game.state = photo.prev;
    photo = null;
    hud.root.classList.remove('photo');
    hud.setVisible(true);
    hud.setCameraLabel('');
    return;
  }
  if (!['playing', 'free', 'complete'].includes(game.state)) return;
  photo = { prev: game.state, focus: 'plane' };
  game.state = 'photo';
  hud.setVisible(false);
  orbit.enabled = true;
  orbit.target.copy(game.fm.pos);
  orbit.minDistance = 6;
  orbit.maxDistance = 2500;
  hud.setCameraLabel('Inspect mode: drag to orbit, wheel to zoom, Z switches subject, O to resume');
  hud.root.classList.remove('hidden');
  hud.root.classList.add('photo');
}
function photoFocus() {
  if (!photo) return;
  photo.focus = photo.focus === 'plane' ? 'zeppelin' : 'plane';
  const tgt = photo.focus === 'plane' ? game.fm.pos : zep.group.position;
  const off = camera.position.clone().sub(orbit.target);
  orbit.target.copy(tgt);
  off.setLength(photo.focus === 'plane' ? 18 : 520);
  camera.position.copy(tgt).add(off);
}

// ------------------------------------------------------------------ screens
const settings = { sound: true, invert: false, mouseSteer: false, assist: true, aerobatic: false, horizon: true, touch: params.touch === '1' || matchMedia('(pointer: coarse)').matches };
function applySettings() {
  input.invert = settings.invert;
  input.mouseSteer = settings.mouseSteer;
  game.fm.assist = settings.assist;
  game.fm.envelope = !settings.aerobatic;
  game.horizonLock = settings.horizon;
  audio.setEnabled(settings.sound);
  if (settings.touch && !input.touchUI) input.buildTouchUI(app);
  if (input.touchUI) input.touchUI.style.display = settings.touch ? '' : 'none';
  hud.root.classList.toggle('touch', settings.touch);
  document.body.classList.toggle('touch-mode', settings.touch);
}
const optionsHTML = () => `
  <div class="opts">
    ${[['sound', 'Sound'], ['invert', 'Invert pitch (W = nose up)'], ['mouseSteer', 'Mouse steering'], ['assist', 'Wing-levelling assist'], ['horizon', 'Horizon-steady chase camera'], ['aerobatic', 'Unrestricted aerobatics (loops & inverted flight)'], ['touch', 'On-screen stick & fire buttons']]
      .map(([k, l]) => `<label><input type="checkbox" data-opt="${k}" ${settings[k] ? 'checked' : ''}/> ${l}</label>`).join('')}
  </div>`;
function bindOptions(screen) {
  screen.querySelectorAll('[data-opt]').forEach((c) =>
    c.addEventListener('change', () => {
      settings[c.dataset.opt] = c.checked;
      applySettings();
    })
  );
}
const controlsHTML = `
  <div class="controls">
    <div><kbd>W</kbd><kbd>S</kbd> nose down / up</div>
    <div><kbd>A</kbd><kbd>D</kbd> roll</div>
    <div><kbd>Q</kbd><kbd>E</kbd> rudder</div>
    <div><kbd>Shift</kbd><kbd>F</kbd> throttle</div>
    <div><kbd>Space</kbd> / left click: fire</div>
    <div><kbd>T</kbd> hold: track target</div>
    <div><kbd>C</kbd> camera · <kbd>O</kbd> inspect</div>
    <div>Right-drag: look · wheel: zoom</div>
    <div><kbd>M</kbd> mouse steer · <kbd>N</kbd> mute</div>
    <div><kbd>Esc</kbd> pause</div>
  </div>`;

function showTitle() {
  const s = hud.screen('title', `
    <div class="kicker">A STORM-FRONT INTERCEPTION</div>
    <h1>Thunderhead<br/>Intercept</h1>
    <p>The armoured airship <b>Leviathan</b>, 320 metres of doped fabric and duralumin, is riding a squall line toward the coast.
    You fly <b>Thunderhead-7</b>, a rotary-engined biplane. Cripple her six engine cars <b>section by section</b>, aft to bow,
    while her gun nests and searchlights hunt you through the rain.</p>
    ${controlsHTML}
    ${optionsHTML()}`, [
    { label: 'Launch sortie', action: () => game.start() },
  ]);
  bindOptions(s);
}

function showPause() {
  if (game.state !== 'playing' && game.state !== 'free') return;
  game.pausedFrom = game.state;
  game.state = 'paused';
  const s = hud.screen('pause', `<h2>Paused</h2>${controlsHTML}${optionsHTML()}`, [
    { label: 'Resume', action: resume },
    { label: 'Restart mission', action: () => { game.checkpoint = null; game.start(); } },
  ]);
  bindOptions(s);
}
function resume() {
  if (game.state !== 'paused') return;
  hud.closeScreens();
  game.state = game.pausedFrom;
}

input.on('key', (code) => {
  if (code === 'Escape' || code === 'KeyP') {
    if (photo) togglePhoto();
    else if (game.state === 'paused') resume();
    else showPause();
  }
  if (code === 'KeyC' && (game.state === 'playing' || game.state === 'free')) game.cycleCamera();
  if (code === 'KeyO') togglePhoto();
  if (code === 'KeyZ') photoFocus();
  if (code === 'KeyN') { settings.sound = !settings.sound; applySettings(); }
  if (code === 'KeyM') { settings.mouseSteer = !settings.mouseSteer; applySettings(); hud.setCameraLabel(settings.mouseSteer ? 'Mouse steering ON' : 'Mouse steering OFF'); setTimeout(() => hud.setCameraLabel(''), 1500); }
  if (code === 'KeyL') { settings.assist = !settings.assist; applySettings(); }
  if (code === 'Enter' && game.state === 'title') game.start();
});
renderer.domElement.addEventListener('pointerdown', () => audio.started && audio.ctx?.resume());

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer?.setSize(innerWidth, innerHeight);
});

applySettings();

// ------------------------------------------------------------------ boot
if (params.autostart || params.autopilot) game.start();
else showTitle();
if (params.t > 0) {
  // fast-forward the simulation for reproducible inspection states
  const steps = Math.round(params.t * 60);
  for (let i = 0; i < steps; i++) {
    env.uTime.value += 1 / 60;
    game.step(1 / 60);
    if (i % 6 === 0) {
      fx.smoke.update(0.1, env.uWind.value);
      fx.fire.update(0.1, null);
      fx.debris.update(0.1);
    }
  }
}

const timer = new THREE.Timer();
let fpsAcc = 0, fpsN = 0;
window.__game = {
  game, zep, fm: game.fm, camera, renderer, scene, clouds, rain, ocean, sky, quality, gpuName, fps: 0, frames: 0,
  // test hook: freeze the simulation and frame a point given in airship-local metres
  inspect(local, from) {
    if (!photo) togglePhoto();
    orbit.target.copy(zep.body.localToWorld(new THREE.Vector3(...local)));
    camera.position.copy(zep.body.localToWorld(new THREE.Vector3(...from)));
    orbit.update();
  },
};

function frame(ts) {
  timer.update(ts);
  const dt = Math.min(timer.getDelta(), 0.1);
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 1) { window.__game.fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  window.__game.frames++;
  const running = !['paused', 'photo'].includes(game.state);
  if (running) {
    env.uTime.value += dt * game.timescale;
    lightning.update(dt * game.timescale, camera.position);
    game.frame(dt);
  } else if (photo) {
    orbit.update();
  }
  if (input.touchUI) input.touchUI.style.display = settings.touch && ['playing', 'free'].includes(game.state) ? '' : 'none';
  flashLight.target.position.copy(camera.position);
  hemi.intensity = 1.6 + env.uFlash.value * 2.5;
  sky.update(camera);
  ocean.update(camera);
  clouds.update(camera, running ? dt : 0);
  fx.smoke.setViewport(renderer.domElement.height, camera);
  fx.fire.setViewport(renderer.domElement.height, camera);
  if (composer) composer.render();
  else renderer.render(scene, camera);
  input.endFrame();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

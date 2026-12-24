import { ACESFilmicToneMapping, Color, DirectionalLight, Object3D, PCFShadowMap, Raycaster, Scene, SRGBColorSpace, Texture, Timer, Vector2, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { Move } from '../ui/Agent';
import { Particles } from '../atmosphere/Particles';
import { makePose, Rig } from '../camera/Rig';
import content from '../content/site.json';
import type { Item, Link, SiteContent } from '../content/types';
import { Pipeline } from '../post/Pipeline';
import { VirtualScroll } from '../scroll/VirtualScroll';
import { Overlay } from '../ui/Overlay';
import { Rail } from '../ui/Rail';
import { ProjectWindow } from '../ui/ProjectWindow';
import { presetFor, PRESETS } from '../windows/presets';
import { ProjectStage } from '../windows/ProjectStage';
import type { Atmosphere } from '../world/World';
import type { BuildContext, Chapter } from '../world/Chapter';
import { Archive } from '../world/chapters/Archive';
import { Board, BOARD_ASPECT } from '../world/chapters/Board';
import { Dock } from '../world/chapters/Dock';
import { Gantry } from '../world/chapters/Gantry';
import { Hall, HallPalette } from '../world/chapters/Hall';
import { Sight } from '../world/chapters/Sight';
import { Timefold } from '../world/chapters/Timefold';
import { Vault } from '../world/chapters/Vault';
import { Wall } from '../world/chapters/Wall';
import { Well } from '../world/chapters/Well';
import { Village } from '../world/village/Village';
import { makeEnvironment, ProceduralTextures } from '../world/materials';
import { World } from '../world/World';
import { away, FpsProbe, SweepMeter } from './frameAverage';
import { detectQuality, makeQuality, Quality, stepDown } from './Quality';

const WHITE = new Color(0xffffff);
const SITE = content as SiteContent;
/** The gate's measuring sweep: 1.6 s end to end and back was tuned for seven chambers; it scales with the route. */
const SWEEP_SECONDS_PER_CHAMBER = 1.6 / 7;
/** The quick pass before it that takes every chamber's first-use work (a frame or two in each), not measured. */
const WARM_SECONDS_PER_CHAMBER = 0.05;

/** One look per chamber; the plunge cross-fades between them. */
const PALETTES: Record<string, HallPalette> = {
  experience: { fog: 0x1c1410, accent: 0xffb86b, shadow: 0x2a1a0c, highlight: 0xffe7c2 },
  education: { fog: 0x141a12, accent: 0xb7d98b, shadow: 0x1a2412, highlight: 0xf0f4d8 },
  skills: { fog: 0x0e1a2b, accent: 0x8fb8ff, shadow: 0x0c1a30, highlight: 0xe6ecff },
  projects: { fog: 0x0c2330, accent: 0x7fd3e0, shadow: 0x0a2a33, highlight: 0xf2e6d2 },
  research: { fog: 0x0b1b2c, accent: 0xa6c8ff, shadow: 0x0a1e3a, highlight: 0xeae4ff },
  certifications: { fog: 0x1a1710, accent: 0xe8c872, shadow: 0x2a2210, highlight: 0xfff1c8 },
  achievements: { fog: 0x1c1012, accent: 0xf2a48b, shadow: 0x2a1012, highlight: 0xffe2d2 },
  softskills: { fog: 0x101a1a, accent: 0x9fe0c8, shadow: 0x0c2420, highlight: 0xe0fff4 },
  writing: { fog: 0x14101f, accent: 0xc9a6ff, shadow: 0x1c1030, highlight: 0xf0e4ff },
  contact: { fog: 0x1f0609, accent: 0xff3b4a, shadow: 0x2a0810, highlight: 0xf4d7b0 },
};

export class Experience {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly rig: Rig;
  readonly chapters: Chapter[];
  readonly world: World;
  readonly scroll: VirtualScroll;
  readonly overlay: Overlay;
  readonly rail: Rail;
  readonly window: ProjectWindow;
  readonly stage: ProjectStage;
  readonly village: Village;
  readonly content = SITE;
  quality: Quality;
  fps = 0;
  /** Chambers built so far, in order: every one is built behind the gate (load), none after it opens. */
  built = 0;
  private stopped = false;
  private started = false;
  private buildCtx!: BuildContext;
  /** A small off-screen target for the first draw of each chamber and each project stage. */
  private readonly warmTarget = new WebGLRenderTarget(64, 64);
  private lastChapter = -1;
  private stageWarmed = false;
  /** Fired when the visitor arrives in another chamber. */
  onChapter?: (id: string) => void;
  /** Each chamber's build, started once by whoever asks first; later askers wait for that same build. */
  private readonly builds = new Map<number, Promise<void>>();
  /** Builds run one at a time, in the order asked: they share the renderer, the scene and the lights' bookkeeping. */
  private buildChain: Promise<void> = Promise.resolve();

  private readonly pipeline: Pipeline;
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private pointerDown = { x: 0, y: 0, t: 0 };
  /** True while a mouse is over the scene (the hover tag needs a pointer to stand beside). */
  private pointerIn = false;
  private readonly ndc = new Vector2();
  private readonly hits: import('three').Intersection[] = [];
  private hoverSlug: string | null = null;
  /** Where the descent stood last frame: when it moves, the scene moves under a still pointer. */
  private lastPosition = -1;
  /** A short smear burst when a window opens or closes. */
  private burst = 0;
  private readonly stageAtmosphere: Atmosphere;
  private readonly particles: Particles;
  private readonly textures: ProceduralTextures;
  private readonly env: Texture;
  private readonly timer = new Timer();
  private readonly pose = makePose();
  private readonly particleColor = new Color();
  private elapsed = 0;
  private probe = new FpsProbe();
  /** The window lost focus at some moment since the last frame (the descent's watch reads it with the gap). */
  private blurred = false;
  private readonly probeOff = new URLSearchParams(location.search).has('tier');

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    // Shadow maps are drawn once per light, off-screen when its chamber is built; only a light over something
    // that moves (the dock's crane) is redrawn now and then. See warmChamber and the chambers' update().
    // Count the whole frame (every composer pass), not just the last pass.
    this.renderer.info.autoReset = false;

    this.quality = detectQuality(this.renderer);
    this.renderer.setPixelRatio(this.quality.dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.rig = new Rig(window.innerWidth / window.innerHeight);
    this.textures = new ProceduralTextures();
    this.env = makeEnvironment(this.renderer);
    this.scene.environment = this.env;

    // Each section has its own world; anything new gets the plain hall until it earns one.
    this.village = new Village(this.quality.tier === 'light' ? 640 : 1024, this.quality.tier === 'light' ? 360 : 576);
    const worlds: Record<string, (s: typeof SITE.sections[number]) => Chapter> = {
      projects: (s) => new Vault(s),
      research: (s) => new Sight(s),
      experience: (s) => new Well(s),
      writing: (s) => new Archive(s),
      services: (s) => new Dock(s, SITE.dock),
      contact: (s) => new Timefold(s, this.village.target.texture),
      // Education on a chalkboard that flies in at the door; walls of cards for the skills (each opening the work
      // that used it) and the certificates.
      education: (s) => new Board(s, PALETTES.education),
      skills: (s) => new Wall(s, PALETTES.skills),
      certifications: (s) => new Wall(s, PALETTES.certifications),
    };
    this.chapters = [new Gantry(SITE), ...SITE.sections.map((s) => (worlds[s.id] ?? ((x) => new Hall(x, PALETTES[x.id] ?? PALETTES.projects)))(s))];
    this.world = new World(this.scene, this.chapters);

    this.scroll = new VirtualScroll(
      this.chapters.map((c) => ({ content: c.contentPx, plunge: c.plungePx, stations: c.stations })),
      this.quality.reducedMotion,
    );

    this.particles = new Particles(this.quality.particles, this.quality.dpr);
    this.scene.add(this.particles.points);

    this.pipeline = new Pipeline(this.renderer, this.scene, this.rig.camera, this.quality);
    this.overlay = new Overlay(this.chapters);
    this.overlay.onLink = (href) => this.follow(href);
    this.rail = new Rail(this.chapters, (k) => void this.travelTo(k), {
      home: 'The headline, the years, the best three builds',
      ...Object.fromEntries(SITE.sections.map((s) => [s.id, s.intro])),
    });

    this.stage = new ProjectStage(window.innerWidth / window.innerHeight, this.env);
    this.stageAtmosphere = { fog: new Color(0x08161c), density: 0.05, grade: this.stage.grade };
    this.window = new ProjectWindow();
    this.window.onClose = () => this.closeProject();
    this.window.onLink = (href) => this.follow(href);

    canvas.addEventListener('pointerdown', (e) => {
      this.pointerDown = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener('pointerup', (e) => {
      const moved = Math.hypot(e.clientX - this.pointerDown.x, e.clientY - this.pointerDown.y);
      if (moved < 8 && performance.now() - this.pointerDown.t < 600) this.onTap(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.pointer.set(e.clientX, e.clientY);
      this.pointerIn = true;
      this.hoverDirty = true;
    });
    canvas.addEventListener('pointerleave', () => {
      this.pointerIn = false;
      this.hoverDirty = true;
    });

    window.addEventListener('resize', this.onResize);
    window.addEventListener('blur', () => (this.blurred = true));
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      // The browser took the graphics card back (phones do, from a tab left in the background). What is on it was drawn
      // once, behind the gate, so the descent cannot go on from here.
      this.window.close();
      this.stop();
      this.overlay.fail('The graphics context was lost. Reload to descend again.');
    });
  }

  /**
   * Everything happens behind the gate: every chamber is built and drawn once, the project stages
   * too, then real frames run under the gate until the tier and render scale that hold a steady
   * frame are found. Nothing is built, compiled or reallocated after the gate opens.
   */
  async load(onProgress: (p: number) => void): Promise<void> {
    this.buildCtx = { quality: this.quality, textures: this.textures, env: this.env, renderer: this.renderer };
    const n = this.chapters.length;
    for (let i = 0; i < n; i++) {
      await this.build(i);
      onProgress(((i + 1) / n) * 0.7);
      await new Promise((r) => window.setTimeout(r, 0));
    }
    // Compile every material and every pass once, at the real size.
    const atm = this.world.applyAtmosphere(this.scroll.state);
    this.world.poseAt(this.scroll.state, this.pose);
    this.rig.update(0, this.pose, 0, 0, true);
    this.particles.update(0, this.rig.camera);
    this.world.update(0, 0, this.scroll.state, this.rig.camera);
    this.pipeline.compile(this.scene, this.rig.camera);
    this.pipeline.warm(atm);
    this.warmStage();
    onProgress(0.78);
    // Real frames under the gate, until the settings hold.
    this.timer.connect(document);
    this.renderer.setAnimationLoop(this.frame);
    await this.settle((p) => onProgress(0.78 + p * 0.22));
    onProgress(1);
  }

  /**
   * The ladder of settings the gate can pick from, measured on a sweep of the camera through every chamber at
   * the real size. The first-use work (textures, first draws at size) is taken by a quick unmeasured pass first;
   * then the top rung is measured once, and when it does not hold a 60 Hz beat the gate jumps to the rung the
   * measurement predicts and confirms it with one more sweep. It used to try every rung in turn, each with a
   * sweep, and often a second one because the first-use hitches had spoilt the first: six seconds on an M1 that
   * holds the top rung, up to twenty-four on a machine that does not (20 Nov 2026).
   */
  private async settle(onProgress: (p: number) => void): Promise<void> {
    if (this.probeOff) return;
    const ladder: { tier: Quality['tier']; scale: number }[] = [
      { tier: 'full', scale: 1 },
      { tier: 'full', scale: 0.85 },
      { tier: 'full', scale: 0.75 },
      { tier: 'medium', scale: 0.75 },
    ];
    // At 60 Hz a frame that fits measures ~16.7 ms (vsync); one that does not measures 20 or more.
    const BUDGET = 17.6;
    // The sweep runs the whole route in a fixed time, so its length decides how long the camera dwells in each chamber:
    // the same dwell whatever the route, else a longer descent (13 chambers, 20 Nov 2026) is measured faster through
    // every chamber than a short one and steps down a tier it can hold (seen on an M1: full at 7 chambers, medium at 13).
    const seconds = SWEEP_SECONDS_PER_CHAMBER * this.chapters.length;
    // A device that opened on a lower tier starts the ladder there. One that opened below the ladder (a weak
    // graphics chip, on the light tier) stays on its tier and only its scale is tried: it used to be sent to the
    // top of the ladder, which put the heaviest setting on the weakest machines.
    const at = ladder.findIndex((l) => l.tier === this.quality.tier);
    const steps = at < 0 ? [1, 0.85, 0.75].map((scale) => ({ tier: this.quality.tier, scale })) : ladder.slice(at);
    this.pipeline.setScale(steps[0].scale);
    await this.sweep(WARM_SECONDS_PER_CHAMBER * this.chapters.length);
    let i = 0;
    while (i < steps.length && !this.stopped) {
      const step = steps[i];
      if (step.tier !== this.quality.tier) this.setTier(step.tier);
      this.pipeline.setScale(step.scale);
      onProgress((i + 0.2) / steps.length);
      const frame = await this.sweep(seconds);
      this.fps = 1000 / frame.steady;
      if (frame.steady <= BUDGET) break;
      // The GPU's share of a frame falls with the square of the render scale, so the scale that would fit is about
      // scale·√(budget/steady); the next rung at or under it is tried next, the ones between are skipped. A frame
      // that no scale of this tier would fit goes to the tier below.
      const want = step.scale * Math.sqrt(BUDGET / frame.steady);
      const next = steps.findIndex((s, j) => j > i && (s.tier !== step.tier || s.scale <= want));
      i = next < 0 ? steps.length : next;
    }
    // Back to the surface, standing still, for the gate to open on.
    this.scroll.position = 0;
    this.scroll.target = 0;
    this.scroll.update(0.016, 0.016);
  }

  /**
   * Run the camera through the whole route while frames draw, and return the frame times: the average, the
   * median and the steady frame (SweepMeter). The sweep lasts `seconds` of time the page was awake: if the
   * visitor is on another tab it waits for them, and carries on when the page is seen.
   */
  private sweep(seconds: number): Promise<{ average: number; median: number; steady: number }> {
    return new Promise((resolve) => {
      const meter = new SweepMeter(seconds * 1000);
      const total = this.scroll.total;
      let last = performance.now();
      // Was the page hidden at any moment since the last frame? Asked three ways, because browsers differ: the
      // event, the state as this frame runs (some still run a frame or so a second in a hidden tab), and the
      // state as the last one ran.
      let hidden = document.hidden;
      // And out of focus at any moment since the last frame (a covered window is still "visible": see `away`).
      let unfocused = !document.hasFocus();
      const onHide = (): void => {
        if (document.hidden) hidden = true;
      };
      const onBlur = (): void => {
        unfocused = true;
      };
      document.addEventListener('visibilitychange', onHide);
      window.addEventListener('blur', onBlur);
      const tick = (): void => {
        const now = performance.now();
        const u = meter.frame(now - last, away(now - last, hidden || document.hidden, unfocused || !document.hasFocus()));
        last = now;
        hidden = document.hidden;
        unfocused = !document.hasFocus();
        // The route end to end, both ways, so every chamber is drawn from both sides.
        const back = u > 0.5 ? 1 - (u - 0.5) * 2 : u * 2;
        this.scroll.position = total * back;
        this.scroll.target = this.scroll.position;
        if (u < 1 && !this.stopped) {
          requestAnimationFrame(tick);
          return;
        }
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('blur', onBlur);
        resolve({ average: meter.average, median: meter.median, steady: meter.steady });
      };
      requestAnimationFrame(tick);
    });
  }

  private async buildChapter(i: number): Promise<void> {
    const c = this.chapters[i];
    await c.build(this.buildCtx);
    this.built = Math.max(this.built, i + 1);
    // Compile its materials now, while it is still out of sight (compile reaches hidden meshes too), with this chamber
    // alone in view: three.js keys every program by the scene's light counts, and those are the LIGHTS budget only
    // while at most three neighbours show. With every built chamber in view the counts grew at each build, and each
    // build compiled a new set of programs the descent never draws: 241 programs, 40 s behind the gate on an Intel
    // Iris Xe in a new browser (9 Dec 2026); compile takes its lights from what is visible.
    this.world.chamberBuilt(c);
    const shown = this.world.showOnly(c);
    this.pipeline.compile(this.scene, this.rig.camera);
    this.world.restore(shown);
    if (c instanceof Timefold) this.village.warm(this.renderer);
    this.warmChamber(c);
  }

  /**
   * One real draw of this chamber alone, into a small target nobody sees: the shadow depth programs
   * and the driver's first-use work for every material happen now, not the first time you see it.
   */
  private warmChamber(c: Chapter): void {
    const shown = this.world.showOnly(c);
    c.poseAt(0, this.pose);
    this.rig.update(0, this.pose, 0, 0, true);
    // Its shadow maps are drawn once, now; from here they are kept, unless the chamber asks again.
    c.group.traverse((o) => {
      const l = o as DirectionalLight;
      if (l.isLight && l.shadow) {
        l.shadow.autoUpdate = false;
        l.shadow.needsUpdate = true;
      }
    });
    const target = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.warmTarget);
    this.drawWhole(c.group, () => this.renderer.render(this.scene, this.rig.camera));
    this.renderer.setRenderTarget(target);
    this.world.restore(shown);
  }

  /** Draw with culling off under `root`: what this pose cannot see is uploaded all the same. */
  private drawWhole(root: Object3D, draw: () => void): void {
    const culled: Object3D[] = [];
    root.traverse((o) => {
      if (!o.frustumCulled) return;
      o.frustumCulled = false;
      culled.push(o);
    });
    draw();
    for (const o of culled) o.frustumCulled = true;
  }

  /** The six project scenes, built and drawn whole once off-screen, so no window opens with a pause. */
  private warmStage(): void {
    if (this.stageWarmed) return;
    this.stageWarmed = true;
    const target = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.warmTarget);
    for (const preset of PRESETS) {
      this.stage.open(preset);
      this.stage.update(0.3, 0.016, 1);
      this.drawWhole(this.stage.scene, () => this.renderer.render(this.stage.scene, this.stage.camera));
    }
    this.stage.close();
    this.renderer.setRenderTarget(target);
  }

  /**
   * Build chamber i once. A second ask (a travel asked for while the gate was still building) waits for the same
   * build instead of building it again: built twice, a chamber's meshes and lights were in the scene twice (audit M29).
   */
  private build(i: number): Promise<void> {
    let p = this.builds.get(i);
    if (!p) {
      p = this.buildChain = this.buildChain.then(() => (this.stopped ? undefined : this.buildChapter(i)));
      this.builds.set(i, p);
    }
    return p;
  }

  /**
   * Warp to chamber k (the rail, a link, the chat), landing on one item's words if one is named. Only once the descent
   * has started: before that the gate is still building and measuring, and a travel would race both.
   */
  async travelTo(k: number, slug?: string): Promise<void> {
    const c = this.chapters[k];
    if (!c || this.stopped || !this.started) return;
    const mine = ++this.request;
    this.window.close(); // and its onClose brings the descent back: closeProject alone left the window on screen
    for (let i = 0; i <= k; i++) await this.build(i);
    if (this.stopped || mine !== this.request) return;
    this.scroll.travel(k, c.texts.find((x) => slug && x.slug === slug)?.t ?? c.texts[0]?.t ?? 0);
  }

  /** The chat's "next", "back", "scroll down": relative to where the visitor is, with no page named. */
  move(what: Exclude<Move, 'written'>): void {
    const k = this.scroll.state.chapter;
    const last = this.chapters.length - 1;
    if (this.window.isOpen && (what === 'back' || what === 'up' || what === 'down')) {
      if (what === 'back') this.window.close();
      return;
    }
    if (what === 'next') void this.travelTo(Math.min(k + 1, last));
    else if (what === 'previous' || what === 'back') void this.travelTo(Math.max(k - 1, 0));
    else if (what === 'top') void this.travelTo(0);
    else if (what === 'bottom') void this.travelTo(last);
    else this.scroll.push(what === 'down' ? 700 : -700);
  }

  start(): void {
    this.scroll.attach();
    this.scroll.enabled = true;
    this.rail.show();
    this.started = true;
    this.frameBoards();
  }

  /**
   * The free place on screen for what a chamber brings up to the camera (the education board): under the header, and
   * beside the chamber's heading or above it, whichever leaves the larger board. Measured from the page (layout boxes,
   * no transforms) when the descent starts, on a resize and on arriving in a chamber, never each frame: a guessed place
   * ran into the rail and the "Book a call" button on a small phone.
   */
  private frameBoards(): void {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const bottomOf = (sel: string): number => {
      const el = document.querySelector<HTMLElement>(sel);
      return el?.offsetParent ? el.offsetTop + el.offsetHeight : 0;
    };
    const top = Math.max(bottomOf('.brand'), bottomOf('#ask'), bottomOf('#rail'), bottomOf('#book')) + 14;
    const floor = H - 44; // above the scroll hint
    this.chapters.forEach((c, k) => {
      if (!(c instanceof Board)) return;
      const head = this.overlay.heading(k);
      const above = { left: 16, top, right: W - 16, bottom: (head?.offsetTop ?? floor) - 16 };
      const beside = { left: head ? head.offsetLeft + head.offsetWidth + 40 : 16, top, right: W - 24, bottom: floor };
      // The height a board of its shape can have in each.
      const fits = (f: typeof above): number => Math.min((f.right - f.left) / BOARD_ASPECT, f.bottom - f.top);
      const f = fits(beside) > fits(above) ? beside : above;
      c.frame(f.left / W, f.top / H, f.right / W, f.bottom / H);
    });
  }

  /** Stop rendering for good (the written page takes over). */
  stop(): void {
    this.stopped = true;
    this.renderer.setAnimationLoop(null);
    this.scroll.enabled = false;
    this.scroll.detach();
  }

  // --- windows --------------------------------------------------------------------------------

  private hoverDirty = false;
  /** Set by main: open the chat (a station's "Ask Dumbledore"). */
  onAsk?: () => void;

  private section(id: string): Item[] {
    return SITE.sections.find((s) => s.id === id)?.items ?? [];
  }

  private get projects(): Item[] {
    return this.section('projects');
  }

  /**
   * Every address inside the descent, wherever it was clicked: a station link, a chip, a line in a window.
   *   #project:slug      a project's window        #item:chamber/slug   any other item's window
   *   #skill:slug        a skill: the work that used it      #go:chamber   warp there      #ask   the chat
   */
  follow(href: string): void {
    if (href.startsWith('#project:')) this.openProject(href.slice('#project:'.length));
    else if (href.startsWith('#item:')) {
      const [id, slug] = href.slice('#item:'.length).split('/');
      this.openItem(id, slug);
    } else if (href.startsWith('#skill:')) this.openSkill(href.slice('#skill:'.length));
    else if (href.startsWith('#go:')) {
      const k = this.chapters.findIndex((c) => c.id === href.slice('#go:'.length));
      if (k >= 0) void this.travelTo(k);
    } else if (href === '#ask') this.onAsk?.();
  }

  /** Any item's window, with "next" running through its chamber. */
  openItem(id: string, slug: string): void {
    const items = this.section(id);
    const i = items.findIndex((x) => x.slug === slug);
    if (i < 0) return;
    const next = items.length > 1 ? items[(i + 1) % items.length] : null;
    this.show(items[i], next ? { label: next.title, href: id === 'projects' ? `#project:${next.slug}` : `#item:${id}/${next.slug}` } : null);
  }

  /** A skill's window: the projects, papers and roles that list it, each a line that opens. */
  openSkill(key: string): void {
    const skill = SITE.skills[key];
    if (!skill) return;
    const kinds = ['project', 'paper', 'role'].map((k) => [k, skill.uses.filter((u) => u.note === k).length] as const).filter(([, n]) => n > 0);
    const summary = `Used in ${kinds.map(([k, n]) => `${n} ${k}${n > 1 ? 's' : ''}`).join(', ')} on this site. Open one.`;
    this.show(
      { slug: `skill:${key}`, title: skill.label, kicker: 'skill', summary, body: '', tags: [], featured: false, blocks: [{ type: 'links', links: skill.uses }] },
      null,
    );
  }

  /** The gems of the vault, when the vault is the current chamber. */
  private clickable(): import('three').Mesh[] {
    const c = this.chapters[this.scroll.state.chapter] as { gems?: import('three').Mesh[] };
    return c.gems ?? [];
  }

  private pick(x: number, y: number): string | null {
    const gems = this.clickable();
    if (!gems.length) return null;
    this.raycaster.setFromCamera(this.ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1), this.rig.camera);
    this.hits.length = 0;
    const hit = this.raycaster.intersectObjects(gems, false, this.hits)[0];
    return hit ? (hit.object.userData.slug as string) : null;
  }

  private onTap(x: number, y: number): void {
    if (this.window.isOpen) return;
    const slug = this.pick(x, y);
    if (slug) this.openProject(slug);
  }

  private readonly peek = document.getElementById('peek') as HTMLElement | null;

  private updateHover(): void {
    if (!this.hoverDirty || this.window.isOpen) return;
    this.hoverDirty = false;
    const slug = this.pointerIn ? this.pick(this.pointer.x, this.pointer.y) : null;
    if (slug !== this.hoverSlug) {
      this.hoverSlug = slug;
      this.renderer.domElement.classList.toggle('is-hover', slug !== null);
      // A tag beside the pointer over a project's screen: its name and an invitation to open it.
      const title = slug ? this.projects.find((p) => p.slug === slug)?.title : undefined;
      if (this.peek) {
        if (title) this.peek.querySelector('.peek__title')!.textContent = title;
        this.peek.classList.toggle('is-on', Boolean(title));
      }
    }
    if (this.peek && slug) this.peek.style.transform = `translate(${Math.round(this.pointer.x + 18)}px, ${Math.round(this.pointer.y + 18)}px)`;
  }

  openProject(slug: string): void {
    this.peek?.classList.remove('is-on');
    this.openItem('projects', slug);
  }

  /**
   * Raise the window over the stage, with the descent paused underneath: a step under way holds where it is, and the
   * texts and the rail behind the window are out of reach.
   */
  private show(item: Item, next: Link | null): void {
    this.request++;
    this.stage.open(presetFor(item.slug));
    this.stage.resize(window.innerWidth / window.innerHeight);
    this.window.open(item, next);
    this.scroll.enabled = false;
    this.scroll.pause();
    this.pipeline.setScene(this.stage.scene, this.stage.camera);
    this.burst = 1;
    this.rail.setCovered(true);
    this.overlay.setCovered(true);
    this.hoverSlug = null;
    this.renderer.domElement.classList.remove('is-hover');
    this.peek?.classList.remove('is-on');
  }

  /** Counts what moves the visitor or opens a window: whatever waited for an earlier one is out of date. */
  private request = 0;

  /**
   * Warp to the vault, then open this project's window when the travel has landed there: not over another chamber if the
   * visitor (or the chat) went on meanwhile. The wait has no time limit: a tab in the background draws nothing, so the
   * travel lands only once it is seen again.
   */
  async goToProject(slug: string): Promise<void> {
    const k = this.chapters.findIndex((c) => c.id === 'projects');
    if (k < 0 || !this.started || this.window.slug === slug) return; // already showing it: a follow-up question shouldn't flicker
    const travel = this.travelTo(k);
    const mine = this.request; // the number that travel took
    await travel;
    const current = (): boolean => !this.stopped && mine === this.request;
    const there = (): boolean => !this.scroll.state.traveling && this.scroll.state.chapter === k;
    while (current() && !there() && !this.scroll.atRest) await new Promise((r) => window.setTimeout(r, 120));
    if (current() && there()) this.openProject(slug);
  }

  closeProject(): void {
    this.stage.close();
    this.pipeline.setScene(this.scene, this.rig.camera);
    this.scroll.enabled = true;
    this.scroll.resume();
    this.rail.setCovered(false);
    this.overlay.setCovered(false);
    this.hoverDirty = true;
    this.burst = 1;
  }

  private frame = (): void => {
    this.renderer.info.reset();
    this.timer.update();
    const raw = this.timer.getDelta();
    const dt = Math.min(raw, 0.1);
    this.elapsed += dt;

    this.burst = Math.max(0, this.burst - dt * 2.2);
    const burstSmear = this.quality.reducedMotion ? 0 : Math.sin(Math.PI * Math.min(1, 1 - this.burst)) * 0.9 * (this.burst > 0 ? 1 : 0);

    if (this.window.isOpen) {
      this.stage.update(this.window.progress, dt, this.elapsed);
      this.particles.update(this.elapsed, this.stage.camera);
      this.pipeline.render(dt, this.elapsed, burstSmear, this.stageAtmosphere);
      this.probeFps();
      return;
    }

    this.scroll.update(dt, raw);
    const st = this.scroll.state;
    if (st.chapter !== this.lastChapter) {
      this.lastChapter = st.chapter;
      this.onChapter?.(this.chapters[st.chapter].id);
      // Arriving where a board will fly in: its free place is measured again (fonts or the rail may have moved since).
      if (this.started && this.chapters[st.chapter] instanceof Board) this.frameBoards();
    }
    // A step or a travel moves the scene under a still pointer: what is under it (the tag, the cursor) is asked again.
    if (this.scroll.position !== this.lastPosition) {
      this.lastPosition = this.scroll.position;
      this.hoverDirty = true;
    }
    this.updateHover();
    this.world.poseAt(st, this.pose);
    // Velocity in chambers-per-second terms for the rig's tilt: scale px/s down.
    this.rig.update(this.elapsed, this.pose, this.scroll.velocity / 1800, this.scroll.smear, this.quality.reducedMotion);

    const atm = this.world.applyAtmosphere(st);
    this.particles.setColor(this.particleColor.copy(atm.fog).lerp(WHITE, 0.72));
    this.particles.update(this.elapsed, this.rig.camera);
    this.world.update(dt, this.elapsed, st, this.rig.camera);

    // The village lives in the last chamber's window: draw it only while that window can be seen.
    const last = this.chapters[st.chapter];
    if (last instanceof Timefold && last.windowInView(st.t)) this.village.render(this.renderer, this.elapsed);

    this.pipeline.render(dt, this.elapsed, Math.max(this.scroll.smear, burstSmear), atm);
    this.overlay.update(st, this.scroll.touched);
    this.rail.update(st);
    this.probeFps();
  };

  /**
   * The descent never re-measures itself; only a collapse that lasts (five seconds under 30 fps,
   * with the tab visible) steps the tier down, and the lightest tier under 12 fps hands over.
   */
  private probeFps(): void {
    if (!this.started || this.probeOff) return;
    const raw = this.timer.getDelta();
    const unfocused = this.blurred || !document.hasFocus();
    this.blurred = false;
    if (away(raw * 1000, document.hidden, unfocused)) {
      this.probe.reset();
      return;
    }
    const fps = this.probe.frame(raw);
    if (fps === null) return;
    const next = stepDown(this.quality.tier);
    if (fps < 30 && next) this.setTier(next);
    else if (fps < 12 && !next) this.onTooSlow?.(fps);
    this.fps = fps;
  }

  /** Set by main: what to do when the device cannot keep up. */
  onTooSlow?: (fps: number) => void;

  setTier(tier: Quality['tier']): void {
    this.quality = makeQuality(tier, this.quality.reducedMotion);
    this.scene.traverse((o) => {
      const l = o as DirectionalLight;
      if (l.isLight && l.shadow) l.shadow.needsUpdate = true;
    });
    this.renderer.setPixelRatio(this.quality.dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.pipeline.setQuality(this.quality);
    this.particles.points.geometry.setDrawRange(0, this.quality.particles);
  }

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.rig.resize(w / h);
    this.stage.resize(w / h);
    this.pipeline.resize(w, h);
    if (this.started) this.frameBoards();
  };
}

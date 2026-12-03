import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { BASE_FOV, makePose } from '../../camera/Rig';
import type { Item, Section } from '../../content/types';
import { clamp } from '../../util/noise';
import type { BuildContext } from '../Chapter';
import { Hall, HallPalette } from './Hall';

/** The slate, in metres (the canvas has the same proportions), and the wooden frame around it. */
const SLATE_W = 3.2;
const SLATE_H = 2.0;
const FRAME = 0.11;
const BOARD_W = SLATE_W + 2 * FRAME;
const BOARD_H = SLATE_H + 2 * FRAME;
/** Width over height, for whoever finds it a place on screen. */
export const BOARD_ASPECT = BOARD_W / BOARD_H;
/**
 * How much of the free place it may fill, and how near and how far it may stand (metres). Farther than FARTHEST it
 * would stand outside the entry tube over the door, whose wall then hid its top (seen on a phone, where the board must
 * be small): it stays nearer and is drawn smaller instead, which looks the same from where the visitor stands.
 */
const FILL = 0.92;
const NEAREST = 2.5;
const FARTHEST = 5.5;
/** The flight in, the flight out (seconds), and how far into the chamber the visitor goes before it leaves (of t). */
const ARRIVE_S = 1.2;
const LEAVE_S = 0.8;
const STAY_T = 0.02;
/** A free handwriting face from Google Fonts (index.html loads it); the site's own face stands in if it is late. */
const CHALK_FONT = '"Caveat", "Instrument Sans", system-ui, sans-serif';
const FONT_WAIT_MS = 2500;

/** One line of his education as the content build writes it: degree, school, dates, grade. */
interface Entry {
  degree: string;
  school: string;
  dates: string;
  grade: string;
}

const entryOf = (it: Item): Entry => ({ degree: it.title, school: it.summary, dates: it.kicker, grade: it.tags[0] ?? '' });

/**
 * The education chamber: no cards. As the visitor arrives at its first stop a green chalkboard in a wooden frame flies
 * in from above and behind and settles in front of the camera with a slight sway, his education written on it in
 * chalk: each entry's degree, school, dates and grade, from the content build (never typed here). It flies off when
 * the visitor moves on, and under reduced motion it is simply there. The overlay carries only the chamber's heading
 * and, for screen readers, the same entries as a list.
 *
 * The board's picture is one canvas, drawn once when the chamber is built; each frame only moves the board, with no
 * allocation (his rule: 60 fps, no frame over 50 ms).
 */
export class Board extends Hall {
  private readonly entries: Entry[];
  /** Fetched from the start, while the chambers before this one build; the board waits for it (a little) to draw. */
  private readonly font = Promise.race([document.fonts.load(`600 64px ${CHALK_FONT}`), new Promise((r) => window.setTimeout(r, FONT_WAIT_MS))]).catch(() => undefined);
  private readonly board = new Group();
  private built = false;
  private reducedMotion = false;
  /** The camera at the first stop, in chamber space: where it stands, where it looks, its up and its right. */
  private readonly eye = new Vector3();
  private readonly ahead = new Vector3();
  private readonly up = new Vector3();
  private readonly right = new Vector3();
  /**
   * The free place on screen it settles in, as shares of the screen (0 at the left and top): what the header and the
   * chamber's heading leave (Experience measures it from the page), with a guess until then.
   */
  private readonly free = { left: 0.08, top: 0.16, right: 0.92, bottom: 0.6 };
  /** Recomputed each frame from the screen's shape: the resting place and facing, and the two places off screen. */
  private readonly rest = new Vector3();
  private readonly away = new Vector3();
  private readonly gone = new Vector3();
  private readonly qRest = new Quaternion();
  private readonly qAway = new Quaternion();
  private readonly qTilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.0).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.35));
  private readonly m = new Matrix4();
  private readonly origin = new Vector3();
  /** The flight under way: where it set off from, its arc's control point, when it began, and which way it goes. */
  private readonly fromPos = new Vector3();
  private readonly fromQuat = new Quaternion();
  private readonly ctrl = new Vector3();
  private since = -Infinity;
  private present = false;
  /** Its size at rest: 1, or less when it stands nearer than its fit asks (FARTHEST). */
  private size = 1;

  constructor(section: Section, palette: HallPalette) {
    super(section, palette);
    this.entries = section.items.map(entryOf);
  }

  /** One stop at the door, where the board comes to the visitor: the chamber's heading, and the entries for screen readers. */
  protected override placeStops(): void {
    const s = this.section;
    this.contentPx = 1400;
    this.stations.push(0);
    this.texts.push({
      t: 0,
      align: 'left',
      kicker: `chamber · ${s.label.toLowerCase()}`,
      title: `${s.label}. <em>${s.intro}</em>`,
      drawn: s.items.map(entryOf).map((e) => [e.degree, e.school, e.dates, e.grade].filter(Boolean).join(', ')),
    });
  }

  /** Nothing on the walls: the entries are on the board. */
  protected override furnish(): void {}

  override async build(ctx: BuildContext): Promise<void> {
    super.build(ctx);
    this.reducedMotion = ctx.quality.reducedMotion;

    // The camera at the first stop, in this chamber's own space.
    const pose = this.poseAt(0, makePose());
    this.eye.copy(pose.position).sub(this.group.position);
    this.ahead.copy(pose.look).sub(this.group.position).sub(this.eye).normalize();
    this.right.crossVectors(this.ahead, new Vector3(0, 1, 0)).normalize();
    this.up.crossVectors(this.right, this.ahead).normalize();

    await this.font;
    const map = new CanvasTexture(drawSlate(this.entries, ctx.quality.tier === 'light' ? 1024 : 1600));
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = Math.min(8, ctx.renderer.capabilities.getMaxAnisotropy());

    // The slate: the chalk catches the chamber's light, and glows a little of its own so it reads in any corner of it.
    const slate = new Mesh(
      new PlaneGeometry(SLATE_W, SLATE_H),
      new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.32, roughness: 0.95, metalness: 0 }),
    );
    const wood = new MeshStandardMaterial({ color: 0x6f4a2c, roughness: 0.62, metalness: 0.02, bumpMap: ctx.textures.grain, bumpScale: 0.5 });
    const back = new Mesh(new BoxGeometry(BOARD_W, BOARD_H, 0.04), wood);
    back.position.z = -0.035;
    this.board.add(slate, back);
    for (const [x, y, w, h] of [
      [0, SLATE_H / 2 + FRAME / 2, BOARD_W, FRAME],
      [0, -SLATE_H / 2 - FRAME / 2, BOARD_W, FRAME],
      [-SLATE_W / 2 - FRAME / 2, 0, FRAME, SLATE_H],
      [SLATE_W / 2 + FRAME / 2, 0, FRAME, SLATE_H],
    ]) {
      const bar = new Mesh(new BoxGeometry(w, h, 0.09), wood);
      bar.position.set(x, y, 0.01);
      this.board.add(bar);
    }
    // The chalk ledge along the bottom, with a stick of chalk on it.
    const ledge = new Mesh(new BoxGeometry(BOARD_W * 0.96, 0.05, 0.16), wood);
    ledge.position.set(0, -BOARD_H / 2 + 0.03, 0.09);
    const chalk = new Mesh(new CylinderGeometry(0.017, 0.017, 0.15, 10), new MeshStandardMaterial({ color: 0xf2efe4, roughness: 0.9 }));
    chalk.rotation.z = Math.PI / 2 - 0.12;
    chalk.position.set(SLATE_W * 0.3, -BOARD_H / 2 + 0.072, 0.11);
    this.board.add(ledge, chalk);
    // It moves, and the chamber's shadow maps are drawn once: a shadow of it would stay where it was drawn.
    this.board.traverse((o) => {
      o.castShadow = false;
      o.receiveShadow = false;
    });

    // Built standing where it settles, so the chamber's first, off-screen draw uploads it too; the first update sends
    // it off to wait out of sight.
    this.place(window.innerWidth / Math.max(1, window.innerHeight));
    this.board.position.copy(this.rest);
    this.board.quaternion.copy(this.qRest);
    this.board.scale.setScalar(this.size);
    this.group.add(this.board);
    this.built = true;
  }

  /** The free place on screen to settle in, as shares of the screen's width and height (0 at the left and the top). */
  frame(left: number, top: number, right: number, bottom: number): void {
    Object.assign(this.free, { left, top, right, bottom });
  }

  /**
   * Where the board rests for a screen of this shape: as near as lets it fill its free place without leaving it, in the
   * middle of it; how it faces the visitor there; and where it waits and leaves to.
   */
  private place(aspect: number): void {
    const tanHalf = Math.tan(((BASE_FOV / 2) * Math.PI) / 180);
    const f = this.free;
    const w = Math.max(0.05, f.right - f.left);
    const h = Math.max(0.05, f.bottom - f.top);
    const fit = Math.max(NEAREST, BOARD_W / (FILL * w * 2 * tanHalf * aspect), BOARD_H / (FILL * h * 2 * tanHalf));
    const d = Math.min(fit, FARTHEST);
    this.size = d / fit;
    // The free place's middle, in the screen's own terms (-1 to 1 across, -1 to 1 up), at that distance.
    const x = f.left + f.right - 1;
    const y = 1 - (f.top + f.bottom);
    this.rest
      .copy(this.eye)
      .addScaledVector(this.ahead, d)
      .addScaledVector(this.right, x * d * tanHalf * aspect)
      .addScaledVector(this.up, y * d * tanHalf);
    // Facing the visitor square on: its front (+z) back along the view, parallel to the screen wherever it stands in it.
    // (Turned toward the camera's position instead, a board off to one side drew wider than its fit and ran off the edge.)
    this.m.lookAt(this.origin, this.ahead, this.up); // z = origin − ahead: toward the visitor
    this.qRest.setFromRotationMatrix(this.m);
    this.qAway.multiplyQuaternions(this.qRest, this.qTilt);
    // It comes from above and behind the visitor, and leaves up and on into the hall.
    this.away.copy(this.eye).addScaledVector(this.up, 5).addScaledVector(this.ahead, -3);
    this.gone.copy(this.rest).addScaledVector(this.up, 7).addScaledVector(this.ahead, 2);
  }

  override update(dt: number, t: number, elapsed: number, camera: PerspectiveCamera, current = false): void {
    super.update(dt, t, elapsed, camera);
    if (!this.built) return;
    const b = this.board;
    this.place(camera.aspect);
    const want = current && t < STAY_T;
    if (want !== this.present) {
      // A new flight, from wherever the board is now; out of sight, an arrival starts above and behind the visitor.
      this.present = want;
      this.since = elapsed;
      if (want && !b.visible) {
        this.fromPos.copy(this.away);
        this.fromQuat.copy(this.qAway);
      } else {
        this.fromPos.copy(b.position);
        this.fromQuat.copy(b.quaternion);
      }
    }
    if (this.reducedMotion) {
      b.visible = want;
      if (want) {
        b.position.copy(this.rest);
        b.quaternion.copy(this.qRest);
        b.scale.setScalar(this.size);
      }
      return;
    }
    if (!want && !b.visible) return;
    const k = clamp((elapsed - this.since) / (want ? ARRIVE_S : LEAVE_S), 0, 1);
    const e = 1 - (1 - k) * (1 - k) * (1 - k); // fast away, gently into place
    const goal = want ? this.rest : this.gone;
    // An arc: arriving, over the middle of the way; leaving, straight up first, out of the visitor's path.
    if (want) this.ctrl.addVectors(this.fromPos, goal).multiplyScalar(0.5).addScaledVector(this.up, 1.2);
    else this.ctrl.copy(this.fromPos).addScaledVector(this.up, 3);
    const a = (1 - e) * (1 - e);
    const c = 2 * (1 - e) * e;
    const g = e * e;
    b.position.set(
      a * this.fromPos.x + c * this.ctrl.x + g * goal.x,
      a * this.fromPos.y + c * this.ctrl.y + g * goal.y,
      a * this.fromPos.z + c * this.ctrl.z + g * goal.z,
    );
    b.quaternion.slerpQuaternions(this.fromQuat, want ? this.qRest : this.qAway, e);
    b.scale.setScalar(this.size);
    if (want) {
      // Hanging in the water: a slight sway and bob once it is there.
      b.rotateZ(Math.sin(elapsed * 0.9) * 0.018 * e);
      b.position.addScaledVector(this.up, Math.sin(elapsed * 1.25) * 0.03 * this.size * e);
    }
    b.visible = want || k < 1;
  }
}

/**
 * The slate's picture, drawn once: dark green with old chalk dust, each entry in chalk (degree, school, then dates and
 * the grade), the strokes broken up a little the way chalk catches the board.
 */
function drawSlate(entries: Entry[], width: number): HTMLCanvasElement {
  const height = Math.round((width * SLATE_H) / SLATE_W);
  const s = width / 1600;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#30503c');
  bg.addColorStop(1, '#223a2c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  // Old chalk dust and the arcs of an eraser, the same every time (a fixed sequence, not chance).
  let seed = 7;
  const next = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 26; i++) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(236, 240, 228, 0.05)');
    g.addColorStop(1, 'rgba(236, 240, 228, 0)');
    ctx.save();
    ctx.translate(next() * width, next() * height);
    ctx.scale((120 + next() * 260) * s, (50 + next() * 110) * s);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = 'rgba(236, 240, 228, 0.035)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    ctx.lineWidth = (60 + next() * 50) * s;
    ctx.beginPath();
    const x = next() * width;
    const y = next() * height;
    ctx.arc(x, y, (260 + next() * 300) * s, -0.6 - next(), 0.4 + next());
    ctx.stroke();
  }

  // The chalk, on a layer of its own so its grain does not touch the slate.
  const chalk = document.createElement('canvas');
  chalk.width = width;
  chalk.height = height;
  const c = chalk.getContext('2d')!;
  const marginX = 110 * s;
  const top = 92 * s;
  const usable = height - top - 84 * s;
  const n = Math.max(1, entries.length);
  const block = usable / n;
  const maxW = width - 2 * marginX;
  // One size for every entry, as large as the block allows and as the widest line fits.
  let size = Math.min(block * 0.34, 96 * s);
  const font = (px: number): string => `600 ${Math.round(px)}px ${CHALK_FONT}`;
  for (const e of entries) {
    for (const [text, k] of [[e.degree, 1], [e.school, 0.66], [`${e.dates}   ${e.grade}`, 0.6]] as const) {
      c.font = font(size * k);
      const w = c.measureText(text).width;
      if (w > maxW) size *= maxW / w;
    }
  }
  c.textBaseline = 'alphabetic';
  c.shadowColor = 'rgba(250, 250, 240, 0.35)';
  c.shadowBlur = 5 * s;
  entries.forEach((e, i) => {
    const y = top + block * i;
    c.fillStyle = 'rgba(246, 245, 234, 0.96)';
    c.font = font(size);
    c.fillText(e.degree, marginX, y + size);
    c.fillStyle = 'rgba(232, 236, 222, 0.88)';
    c.font = font(size * 0.66);
    c.fillText(e.school, marginX, y + size * 1.86);
    c.font = font(size * 0.6);
    c.fillText(e.dates, marginX, y + size * 2.62);
    if (e.grade) {
      // The grade in yellow chalk, after the dates.
      const at = marginX + c.measureText(`${e.dates}   `).width;
      c.fillStyle = 'rgba(244, 214, 122, 0.95)';
      c.fillText(e.grade, at, y + size * 2.62);
    }
    if (i < entries.length - 1) {
      // A short chalk rule between entries.
      c.shadowBlur = 0;
      c.strokeStyle = 'rgba(232, 236, 222, 0.28)';
      c.lineWidth = 3 * s;
      c.beginPath();
      c.moveTo(marginX, y + block - 0.16 * block);
      c.lineTo(marginX + 180 * s, y + block - 0.17 * block);
      c.stroke();
      c.shadowBlur = 5 * s;
    }
  });
  // Chalk grain: every stroke loses a little here and there.
  const img = c.getImageData(0, 0, width, height);
  const px = img.data;
  for (let i = 3, p = 0; i < px.length; i += 4, p++) {
    if (px[i] === 0) continue;
    const h = Math.imul(p ^ (p >>> 7), 0x2c1b3c6d) >>> 24;
    px[i] = (px[i] * (150 + (h % 106))) >> 8;
  }
  c.putImageData(img, 0, 0);
  ctx.drawImage(chalk, 0, 0);
  return canvas;
}

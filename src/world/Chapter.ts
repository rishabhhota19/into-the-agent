import { CatmullRomCurve3, Color, Group, PerspectiveCamera, Texture, Vector3, WebGLRenderer } from 'three';
import type { Pose } from '../camera/Rig';
import type { Chip, Link } from '../content/types';
import type { Quality } from '../experience/Quality';
import type { ProceduralTextures } from './materials';

export interface Grade {
  /** Colour the shadows lean toward. */
  shadow: Color;
  /** Colour the highlights lean toward. */
  highlight: Color;
  saturation: number;
}

export interface StationText {
  /** Content-local position (0..1) where this text is fully on. */
  t: number;
  /** The content item this text is about, the same slug the written site's anchors use. */
  slug?: string;
  align: 'left' | 'right' | 'center';
  /** Stands in the upper corner instead of the lower: one of two cards on the same stop. */
  top?: boolean;
  /** A smaller card (the first frame's top projects card), so two fit on one stop. */
  compact?: boolean;
  kicker?: string;
  /** May contain <em> for a dimmed run. */
  title: string;
  /** A sub-heading under the title. */
  sub?: string;
  /** Big numbers under the words, a few words each. */
  facts?: { n: string; label: string }[];
  /** A short list inside the card: a name, a line about it and a small button each (on a small phone only the button, named `short`). */
  picks?: { title: string; short: string; body: string; link: Link }[];
  body?: string;
  /** Chips under the body: words, or things to open. */
  tags?: (Chip | string)[];
  link?: Link;
  /** Several cards on one stop, zigzagging across the screen (the best three builds), each with its own title, words and link. */
  cards?: { kicker?: string; title: string; body?: string; tags?: string[]; link?: Link }[];
  /** What the scene itself writes at this stop (the education chalkboard), as a list only screen readers hear. */
  drawn?: string[];
}

export interface BuildContext {
  quality: Quality;
  textures: ProceduralTextures;
  env: Texture;
  renderer: WebGLRenderer;
}

/**
 * One chamber of the descent. Chambers are chained in one scene: each one's
 * `exit` says where the next one's origin sits, so every plunge is a real drop
 * through real geometry. Each owns a camera path, stations, texts and an atmosphere.
 */
export abstract class Chapter {
  abstract readonly id: string;
  abstract readonly label: string;
  abstract readonly fog: Color;
  abstract readonly fogDensity: number;
  abstract readonly grade: Grade;
  /** The chamber's signature colour; the text layer takes it for kickers, emphasis and chips. */
  readonly accent = new Color(0x7fd3e0);
  readonly stations: number[] = [];
  readonly texts: StationText[] = [];
  /** Offset from this chamber's origin to the next chamber's origin. */
  readonly exit = new Vector3(0, -64, 0);
  /** True when something in the chamber casts a shadow that moves (the shadow maps are redrawn while it is in view). */
  readonly movingShadows: boolean = false;
  /** Wheel pixels across the content and across the plunge that follows it. */
  contentPx = 2600;
  plungePx = 1100;

  readonly group = new Group();
  private posCurve!: CatmullRomCurve3;
  private lookCurve!: CatmullRomCurve3;

  protected definePath(points: [Vector3, Vector3][]): void {
    this.posCurve = new CatmullRomCurve3(points.map((p) => p[0]), false, 'centripetal');
    this.lookCurve = new CatmullRomCurve3(points.map((p) => p[1]), false, 'centripetal');
  }

  /** Arc-length position (0..1) of each path point, for placing stations on the points. */
  protected pathFractions(count: number): number[] {
    const lengths = this.posCurve.getLengths(400);
    const total = lengths[lengths.length - 1] || 1;
    return Array.from({ length: count }, (_, j) => {
      const u = j / Math.max(1, count - 1);
      return lengths[Math.round(u * 400)] / total;
    });
  }

  /** World-space pose at content-local progress t (arc length along the position path). */
  poseAt(t: number, out: Pose): Pose {
    this.posCurve.getPointAt(t, out.position);
    // The look curve has its own arc lengths; sample it by the same curve parameter, not by its distance.
    const u = this.posCurve.getUtoTmapping(t, 0);
    this.lookCurve.getPoint(u, out.look);
    out.position.add(this.group.position);
    out.look.add(this.group.position);
    return out;
  }

  abstract build(ctx: BuildContext): Promise<void> | void;

  /**
   * Each frame while the chamber is in view. `t` is the visitor's progress through it (1 once they are past it, 0 before
   * they reach it); `current` is true only while they are in it, not passing through on a travel or dropping out of it.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  update(_dt: number, _t: number, _elapsed: number, _camera: PerspectiveCamera, _current = false): void {}
}

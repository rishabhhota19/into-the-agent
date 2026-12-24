/** The scenes a project's window can open with (built in ProjectStage). */
export type Preset = 'agent' | 'xray' | 'market' | 'device' | 'swarm' | 'crystal';
export const PRESETS: Preset[] = ['agent', 'xray', 'market', 'device', 'swarm', 'crystal'];

/** Which scene a project opens with, by its slug (its file name in the portfolio's content/projects); npm test checks each slug still exists. */
export const PRESET_OF: Record<string, Preset> = {
  'portfolio-agent': 'agent',
  'oa-classification': 'xray',
  turbotrade: 'market',
  'gemma-3n-on-device': 'device',
  'product-launch-system': 'swarm',
};

/** Anything unlisted gets the crystal. */
export const presetFor = (slug: string): Preset => PRESET_OF[slug] ?? 'crystal';

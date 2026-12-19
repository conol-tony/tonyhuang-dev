/** The /uses/ page — the hardware and software I use day to day. */
export interface UsesGroup {
  title: string;
  items: { name: string; note?: string }[];
}

export const uses: UsesGroup[] = [
  {
    title: 'Hardware',
    items: [
      { name: 'LilyGO T-Display', note: 'ESP32 + a small screen for hardware experiments.' },
      { name: 'TODO: your desk setup', note: 'monitor, keyboard, mic, camera' },
    ],
  },
  {
    title: 'Software',
    items: [
      { name: 'Claude Code', note: 'Most of my coding is done with an agent these days.' },
      { name: 'Astro', note: 'This site.' },
      { name: 'Cloudflare Workers', note: 'Where this site runs.' },
    ],
  },
  {
    title: 'Writing',
    items: [
      { name: 'Markdown + git', note: 'Everything here lives in a repo.' },
    ],
  },
];

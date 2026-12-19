/** The /now/ page — what I'm focused on at this point in my life. Keep it dated. */
export interface NowSection {
  heading: string;
  items: string[];
}

export const now = {
  updated: '2026-12-19',
  sections: [
    {
      heading: 'Building',
      items: [
        'Cohdl — a language and toolchain for hardware.',
        'Conol — an agent workspace for getting real work done.',
      ],
    },
    {
      heading: 'Thinking about',
      items: [
        'How hardware people can use AI agents without losing the craft.',
        'Small tools that last longer than the hype cycle.',
      ],
    },
    {
      heading: 'Elsewhere',
      items: ['Based in Singapore.'],
    },
  ] satisfies NowSection[],
} as const;

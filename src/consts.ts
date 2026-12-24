export const SITE = {
  title: 'Tony Huang',
  url: 'https://tonyhuang.dev',
  description: 'Tony Huang — writing and projects on hardware, software and AI.',
} as const;

/** Shown in link previews of pages that have no image of their own. 1200×630. */
export const DEFAULT_OG_IMAGE = '/og.png';

export const NAV = [
  { href: '/', label: 'Profile' },
  { href: '/blog', label: 'Blog' },
  { href: '/projects', label: 'Projects' },
] as const;

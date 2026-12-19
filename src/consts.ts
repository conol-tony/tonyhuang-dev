export const SITE = {
  title: 'Tony Huang',
  tagline: 'Engineer. I build things that sit between hardware, software and AI.',
  description:
    'Personal site of Tony Huang — writing, talks and projects on hardware, software and AI.',
  url: 'https://tonyhuang.dev',
  author: 'Tony Huang',
  email: 'tony@conol.ai',
  // Update these to the handles you want to surface.
  links: [
    { label: 'GitHub', href: 'https://github.com/conol-tony' },
    { label: 'Cohdl', href: 'https://cohdl.ai' },
    { label: 'Conol', href: 'https://conol.ai' },
  ],
} as const;

export const NAV = [
  { href: '/writing/', label: 'Writing' },
  { href: '/projects/', label: 'Projects' },
  { href: '/speaking/', label: 'Speaking' },
  { href: '/now/', label: 'Now' },
  { href: '/about/', label: 'About' },
] as const;

/** Secondary links, shown in the footer. */
export const FOOTER_NAV = [
  { href: '/uses/', label: 'Uses' },
  { href: '/links/', label: 'Links' },
  { href: '/colophon/', label: 'Colophon' },
  { href: '/rss.xml', label: 'RSS' },
] as const;

/** What I'm currently spending my time on — shown on the home page. */
export const NOW = [
  { label: 'Cohdl', note: 'A language and toolchain for hardware.', href: 'https://cohdl.ai' },
  { label: 'Conol', note: 'An agent workspace for getting real work done.', href: 'https://conol.ai' },
  { label: 'OpenWalkieTalkie', note: 'An open-source, offline-first walkie-talkie.', href: 'https://openwalkietalkie.org' },
] as const;

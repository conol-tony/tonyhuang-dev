export interface Project {
  name: string;
  description: string;
  href?: string;
  repo?: string;
  /** 'now' = actively building, 'shipped' = out in the world, 'past' = archive */
  status: 'now' | 'shipped' | 'past';
  year?: string;
}

/** Projects, shown on /projects/ and (the featured ones) on the home page. */
export const projects: Project[] = [
  {
    name: 'Cohdl',
    description: 'A language and toolchain for hardware.',
    href: 'https://cohdl.ai',
    status: 'now',
  },
  {
    name: 'Conol',
    description: 'An agent workspace for getting real work done.',
    href: 'https://conol.ai',
    status: 'now',
  },
  {
    name: 'OpenWalkieTalkie',
    description: 'Open-source, offline-first walkie-talkie for the desktop.',
    href: 'https://openwalkietalkie.org',
    status: 'shipped',
  },
  {
    name: 'saaa.dev',
    description: 'Software as an API — turn any codebase into a clean, composable HTTP API.',
    href: 'https://saaa.dev',
    repo: 'https://github.com/conol-tony/saaa-dev',
    status: 'shipped',
  },
  {
    name: 'daikin-remote',
    description: 'Emulator of a Daikin AC remote with a LilyGO T-Display.',
    repo: 'https://github.com/conol-tony/daikin-remote',
    status: 'shipped',
  },
];

export const featuredProjects = projects.filter((p) => p.status === 'now').slice(0, 3);

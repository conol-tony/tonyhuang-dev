/** The profile shown on /about/. Edit freely — this is starter copy. */
export const profile = {
  name: 'Tony Huang',
  role: 'Founder & engineer',
  location: 'Singapore',
  bio: [
    'I’m Tony Huang, a founder and engineer based in Singapore. I build tools that sit between hardware and software, and lately, between software and AI.',
    'Right now I’m working on Cohdl, a language and toolchain for hardware, and Conol, an agent workspace for getting real work done.',
  ],
  /** Background timeline — add or edit entries here. */
  experience: [
    {
      period: 'now',
      title: 'Founder',
      org: 'Cohdl',
      note: 'A language and toolchain for hardware.',
    },
    {
      period: 'now',
      title: 'Founder',
      org: 'Conol',
      note: 'An agent workspace for getting real work done.',
    },
    {
      period: 'past',
      title: 'Open source',
      org: 'OpenMicroDial',
      note: 'Open hardware and desktop tools — see Projects.',
    },
  ],
} as const;

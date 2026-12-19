export interface Talk {
  event: string;
  title: string;
  /** ISO date, e.g. '2026-11-14' */
  date: string;
  location: string;
  description?: string;
  slides?: string;
  video?: string;
}

/**
 * Talks, newest first.
 * Example entry below — replace with your own.
 */
export const talks: Talk[] = [
  {
    event: 'Example Conf',
    title: 'Building hardware tools in the open',
    date: '2026-11-14',
    location: 'Singapore',
    description:
      'A sample talk entry, kept here so the speaking page has something to render. Delete it when the first real talk lands.',
    slides: 'https://example.com/slides',
  },
];

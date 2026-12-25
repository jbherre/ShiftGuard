import type { ReactElement } from 'react';

const PATHS = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  pipe: 'M6 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm0 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm12-7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 8v8m0-3c0-1.500 1-1.500 9.500-1.500',
  repo: 'M6 3h13v14H7.500A2.500 2.500 0 0 0 5 19.500V5a2 2 0 0 1 1-2zM5 19.500A1.500 1.500 0 0 0 6.500 21H19v-4M9 7h6',
  admin:
    'M4 7h9m4 0h3M4 17h3m4 0h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  find: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm5-2 5 5',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13l2 2 4-4',
  x: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  stop: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM7.500 12h9',
  warn: 'M12 4l9 16H3zM12 10v4m0 3v.2',
  link: 'M10 14l9-9m-6 0h6v6M17 14v5H5V7h5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-14v5l3 2',
  play: 'M7 4.500v15l12-7.500z',
  pause: 'M8.500 5v14M15.500 5v14',
  theme: 'M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z',
  chev: 'M9 5l7 7-7 7',
  up: 'M5 15l7-7 7 7',
  down: 'M5 9l7 7 7-7',
  grow: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  out: 'M10 5H5v14h5M14 8l4 4-4 4M9 12h9',
} as const;
export type IconName = keyof typeof PATHS;

/** Decoration: the text next to it, or the label of its button, says the same. */
export function Icon(props: { name: IconName; className?: string }): ReactElement {
  return (
    <svg className={`i ${props.className ?? ''}`.trim()} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[props.name]} />
    </svg>
  );
}

export function Logo(): ReactElement {
  return (
    <svg viewBox="0 0 32 36" aria-hidden="true">
      <path
        className="l1"
        d="M16 0l16 5.500V17c0 9.500-6.500 15.500-16 19C6.500 32.500 0 26.500 0 17V5.500z"
      />
      <path className="l2" d="M8.500 17.500l5.500 5.500L24 12.500" />
    </svg>
  );
}

const paths = {
  box: 'M4 7V4h3M13 4h3v3M16 13v3h-3M7 16H4v-3',
  brush: 'M16 4 9.500 10.500M9 10l2 2c0 3-2.500 4.500-7 4 1.500-1 1.300-2 1.700-3.400C6.200 11 7.500 10 9 10Z',
  eraser: 'M7.500 16 4 12.500 12 4.500l4.500 4.500-7 7ZM8 8.500l4.500 4.500M7.500 16H16',
  move: 'M10 3v14M3 10h14M8 5l2-2 2 2M8 15l2 2 2-2M5 8l-2 2 2 2M15 8l2 2-2 2',
  undo: 'M7 4 3.500 7.500 7 11M4 7.500h7.500a4.500 4.500 0 0 1 0 9H8',
  redo: 'm13 4 3.500 3.500L13 11M16 7.500H8.500a4.500 4.500 0 0 0 0 9H12',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  fit: 'M3.500 7V3.500H7M13 3.500h3.500V7M16.500 13v3.500H13M7 16.500H3.500V13',
  play: 'M6.500 4v12l9-6-9-6Z',
  back: 'm12.500 4-6 6 6 6',
  next: 'm7.500 4 6 6-6 6',
  check: 'm4.500 10.500 3.500 3.500 7.500-8',
  close: 'm5 5 10 10M15 5 5 15',
};

export type IconName = keyof typeof paths;

export const Icon = ({ name }: { name: IconName }) => (
  <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
);

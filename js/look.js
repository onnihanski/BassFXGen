// App looks (#66): the same page parts, placed differently. Pure, no DOM:
// js/look-ui.js moves the parts and sets the body class.
//
// Each look lists, for each column of the page, the parts it holds in order.
// A part is an element with data-piece="<name>" in index.html. Every look
// places every part exactly once (tests/look.test.js).

export const PIECES = [
  'brand', 'pedal', 'modes', 'create', 'live', 'look',
  'gen', 'settings', 'match', 'recipe', 'library', 'favourites', 'midi',
];

export const COLUMNS = ['top', 'left', 'centre', 'right'];

export const LOOKS = {
  // A recording app: transport on top, a browser on the left, the board and
  // the audio in the middle, an inspector on the right.
  daw: {
    label: 'DAW',
    columns: {
      top: ['brand', 'pedal', 'create', 'live', 'look'],
      left: ['favourites'],
      centre: ['recipe', 'library', 'match'],
      right: ['modes', 'gen', 'settings', 'midi'],
    },
  },
  // Frosted panels around a floating board.
  glass: {
    label: 'Glass',
    columns: {
      top: ['brand', 'modes', 'pedal', 'live', 'look'],
      left: ['gen', 'create', 'settings', 'match'],
      centre: ['recipe', 'library'],
      right: ['favourites', 'midi'],
    },
  },
};

export const DEFAULT_LOOK = 'daw';

/** A known look id, or the default for anything else (old or missing value). */
export function normaliseLook(value) {
  return typeof value === 'string' && Object.hasOwn(LOOKS, value) ? value : DEFAULT_LOOK;
}

/** [column, [part names]] pairs of a look, in page order. */
export function placement(look) {
  const { columns } = LOOKS[normaliseLook(look)];
  return COLUMNS.map((column) => [column, columns[column] ?? []]);
}

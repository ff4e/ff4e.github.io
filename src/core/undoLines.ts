/**
 * The added lines (src/data/addedLines.ts) that tell the player about Undo. While one is said,
 * the Undo button is pointed out: the touch button, the desktop panel's UNDO or a TV's legend.
 */
export const UNDO_LINES: readonly string[] = [
  '1st-m-zpet', // PRVNI: "And if it was only the last move, just undo it."
  '1st-v-vratit', // PRVNI: "Or undo a few moves, until she comes back in."
  'help26', // KUFRIK's finale: "Just undo the last move."
  'help28', // KUFRIK's finale: "You can undo as many moves as you like"
  'pra-m-zpet', // PRAVIDLA: "Or undo a few moves."
  'vrak-v-zpet', // VRAK: "Or we could just undo the last few moves."
  'smrt-v-zpet', // any room, the little fish just died
  'smrt-m-zpet', // any room, the big fish just died
];

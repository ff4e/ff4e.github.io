/** `catalog.json`: the conversations the studio offers. See README.md for how it was made. */
export interface Conversation {
  /** The first of `openers`; the decision is filed under it. */
  id: string;
  /** What makes it happen. */
  when: string;
  /** Every line it can open with. */
  openers: string[];
  /** Every line it can contain. */
  lines: string[];
  /** Does the original have another version: other words, only a shorter or longer one, or none? */
  variants: 'other words' | 'length' | 'none';
  /** It recurs in the original too, and an undo brings it back sooner. */
  recurs?: boolean;
  /** The room lets it come back only while it has a version the player has not heard. */
  newOnly?: boolean;
  /**
   * Only where the undo goes back past the event this room rewinds as a whole (the early
   * `return` in its `restorePresentation`); otherwise what was said stays said.
   */
  rare?: boolean;
  /** Per scan of 12 runs: taken back by an undo, came again, came again with nothing new. */
  undone?: number;
  back?: number;
  repeats?: number;
}
export interface Catalog {
  rooms: Record<string, Conversation[]>;
  /** Openers of what recurs by the room's own clock; an undo does not bring these back. */
  ownClock: Record<string, string[]>;
}

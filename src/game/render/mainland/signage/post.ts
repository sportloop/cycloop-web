/**
 * Posts and stakes stand behind the board: the z (local, +Z = face) of a post
 * of radius `r` whose front just clears a plate whose back is at `backZ`.
 * Every sign builder (here, the village entry boards and the strade sector
 * boards) seats its posts with this, so no post or clamp pokes through a face.
 */
export const postBehind = (backZ: number, r: number) => backZ - r - 0.012;

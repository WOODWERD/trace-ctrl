// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Solves small sets of linear equations. Finding how a camera sees a flat surface comes down to these.

/**
 * One row per unknown, holding its factors and then the value they add up to.
 * Returns the unknowns, or null if the equations don't settle them. Works in the rows given.
 */
export function solveEquations(rows) {
  const count = rows.length;
  for (let column = 0; column < count; column++) {
    let pivot = column;
    for (let row = column + 1; row < count; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-14) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let row = 0; row < count; row++) {
      if (row === column) continue;
      const factor = rows[row][column] / rows[column][column];
      if (factor === 0) continue;
      for (let j = column; j <= count; j++) rows[row][j] -= factor * rows[column][j];
    }
  }
  return rows.map((row, i) => row[count] / row[i]);
}

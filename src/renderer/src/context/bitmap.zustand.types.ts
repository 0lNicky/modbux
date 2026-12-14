export interface BitMapZustand {
  /** Grid row id of the expanded bitmap row, null if none. */
  expandedRowId: string | null
  toggleExpanded: (rowId: string) => void
  /**
   * How tall the expanded detail panel renders, measured rather than assumed.
   *
   * The grid's row positions come from `getRowHeight`, so the panel's height
   * has to reach it or the rows below sit under the ones above them and the
   * last of them cannot be scrolled to. No constant can say it: the panel is
   * four rows of bit cards above 560px of container width and eight below.
   */
  detailHeight: number
  setDetailHeight: (height: number) => void
}

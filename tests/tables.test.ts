import { expect, it } from 'vitest'
import { withSize } from '../src/renderer/src/TableDialog'

const cell = { text: 'x', bold: false, latex: false }

it('a table grows without losing its cells or the lines around the heading', () => {
  const table = { columns: ['l', 'r'], rules: ['\\toprule', '\\midrule', '', '\\bottomrule'], rows: [[cell, cell], [cell, cell], [cell, cell]] }
  const bigger = withSize(table, 5, 3)
  expect(bigger.columns).toEqual(['l', 'r', 'l'])
  expect(bigger.rows.map((cells) => cells.map(({ text }) => text).join('|'))).toEqual(['x|x|', 'x|x|', 'x|x|', '||', '||'])
  expect(bigger.rules).toEqual(['\\toprule', '\\midrule', '', '', '', '\\bottomrule'])
  expect(withSize(table, 1, 1)).toEqual(table)
})

import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Dialog } from './Dialog'
import { type Cell, type Table, tableOf } from './editor/floats'
import { NUMBER, tableIn } from './editor/paste'

const EMPTY: Cell = { text: '', bold: false, latex: false }
const NEW = tableOf([0, 1, 2].map(() => [EMPTY, EMPTY, EMPTY]), ['l', 'l', 'l'])
const SIDES = { l: 'Left', c: 'Center', r: 'Right' }
/** The letter in a column such as `|l|` that says where its text goes. */
const SIDE = /(?<![^|}])[lcr](?![^|@])/

interface Props {
  table?: Table
  onSave(table: Table): void
  onClose(): void
}

export function TableDialog({ table: old = NEW, onSave, onClose, table: given }: Props) {
  const [table, setTable] = useState(old)
  const [at, setAt] = useState({ row: 0, column: 0 })
  const grid = useRef<HTMLTableElement>(null)
  const { rows, columns, rules } = table
  const width = columns.length

  const setCell = (row: number, column: number, change: Partial<Cell>) =>
    setTable({ ...table, rows: rows.map((cells, r) => (r === row ? cells.map((cell, c) => (c === column ? { ...cell, ...change } : cell)) : cells)) })
  const addRow = () => setTable(withSize(table, rows.length + 1, width))
  const goTo = (row: number, column: number) => requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-cell="${row}-${column}"]`)?.focus())

  useEffect(() => void goTo(0, 0), [])

  const removeRow = (row: number) => {
    // The lines around the heading stay where they are.
    const plain = rules.findIndex((rule, i) => i > 0 && i < rules.length - 1 && !rule)
    setTable({ ...table, rows: rows.toSpliced(row, 1), rules: rules.toSpliced(plain < 0 ? Math.max(1, rules.length - 2) : plain, 1) })
  }
  const removeColumn = (column: number) =>
    setTable({ ...table, columns: columns.toSpliced(column, 1), rows: rows.map((cells) => cells.toSpliced(column, 1)) })

  const onKeyDown = (event: KeyboardEvent, row: number, column: number) => {
    const to = { Enter: row + 1, ArrowDown: row + 1, ArrowUp: row - 1 }[event.key]
    if (to !== undefined) {
      event.preventDefault()
      if (to === rows.length && event.key === 'Enter') addRow()
      if (to >= 0) goTo(to, column)
    } else if (event.key === 'b' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      setCell(row, column, { bold: !rows[row][column].bold })
    }
  }
  /** Cells copied from Excel, Word or a web page fill the cells from here on. */
  const onPaste = (event: ClipboardEvent, row: number, column: number) => {
    const text = event.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, '')
    // The text alone does not say where a cell with several lines ends.
    const found = tableIn(event.clipboardData.getData('text/html'))?.table ?? (/[\t\n]/.test(text) ? tableOfText(text) : null)
    if (!found) return
    event.preventDefault()
    // A new table takes the size of what is pasted.
    if (!given && rows.flat().every(({ text }) => !text)) return setTable(found)
    const bigger = withSize(table, row + found.rows.length, column + found.columns.length)
    setTable({ ...bigger, rows: bigger.rows.map((cells, r) => cells.map((cell, c) => found.rows[r - row]?.[c - column] ?? cell)) })
  }

  return (
    <Dialog
      title="Table"
      className="table-dialog"
      save={given ? 'Save' : 'Insert'}
      onSave={() => onSave(table)}
      onClose={onClose}
      actions={() => (
        <>
          <button type="button" onClick={addRow}>
            Add row
          </button>
          <button type="button" onClick={() => setTable(withSize(table, rows.length, width + 1))}>
            Add column
          </button>
          <button
            type="button"
            aria-pressed={rows[at.row]?.[at.column]?.bold ?? false}
            disabled={rows[at.row]?.[at.column]?.latex ?? true}
            title="Bold text in this cell (Ctrl+B)"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setCell(at.row, at.column, { bold: !rows[at.row][at.column].bold })}
          >
            <b>B</b> Bold cell
          </button>
        </>
      )}
    >
      <p>You can paste cells from Excel, Word or a web page. The first row is the heading.</p>
      <div className="table-grid">
        <table ref={grid}>
          <thead>
            <tr>
              {columns.map((column, c) => (
                <th key={c}>
                  <span>
                    <select
                      aria-label={`Side of column ${c + 1}`}
                      value={SIDE.exec(column)?.[0] ?? ''}
                      onChange={(event) => setTable({ ...table, columns: columns.with(c, column.replace(/(?<=^[|]*)(?:>\{[^{}]*\})?(?:[lcr]|[pmb]\{[^{}]*\})/, event.target.value)) })}
                    >
                      {!SIDE.test(column) && <option value="">Wrapped</option>}
                      {Object.entries(SIDES).map(([side, name]) => (
                        <option key={side} value={side}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="quiet" aria-label={`Delete column ${c + 1}`} title="Delete column" disabled={width === 1} onClick={() => removeColumn(c)}>
                      ×
                    </button>
                  </span>
                </th>
              ))}
              <td />
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, r) => (
              <tr key={r}>
                {cells.map((cell, c) => (
                  <td key={c}>
                    <input
                      data-cell={`${r}-${c}`}
                      aria-label={`Row ${r + 1}, column ${c + 1}`}
                      className={[cell.bold && 'bold', cell.latex && 'latex', r === 0 && 'heading'].filter(Boolean).join(' ')}
                      title={cell.latex ? 'This cell has LaTeX in it' : undefined}
                      value={cell.text}
                      onFocus={() => setAt({ row: r, column: c })}
                      onChange={(event) => setCell(r, c, { text: event.target.value })}
                      onKeyDown={(event) => onKeyDown(event, r, c)}
                      onPaste={(event) => onPaste(event, r, c)}
                    />
                  </td>
                ))}
                <td>
                  <button type="button" className="quiet" aria-label={`Delete row ${r + 1}`} title="Delete row" disabled={rows.length === 1} onClick={() => removeRow(r)}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  )
}

/** Lines with tabs between the cells. Numbers go on the right. */
export function tableOfText(text: string): Table {
  const lines = text.split('\n').map((line) => line.split('\t').map((cell) => ({ ...EMPTY, text: cell.trim() })))
  const rows = lines.map((cells) => Array.from({ length: Math.max(...lines.map(({ length }) => length)) }, (_, c) => cells[c] ?? EMPTY))
  const isNumbers = (c: number) => rows.slice(1).some((cells) => cells[c].text) && rows.slice(1).every((cells) => !cells[c].text || NUMBER.test(cells[c].text))
  return tableOf(rows, rows[0].map((_, c) => (isNumbers(c) ? 'r' : 'l')))
}

/** The table with at least this many rows and columns. */
export function withSize(table: Table, height: number, width: number): Table {
  const newColumns = Array<string>(Math.max(0, width - table.columns.length)).fill('l')
  const newRows = Math.max(0, height - table.rows.length)
  const all = [...table.columns, ...newColumns]
  const { rules } = table
  // A new row has the same line above it as the one before.
  const line = rules.length > 3 ? rules.at(-2)! : ''
  return {
    columns: all,
    rows: [...table.rows.map((cells) => [...cells, ...newColumns.map(() => EMPTY)]), ...Array.from({ length: newRows }, () => all.map(() => EMPTY))],
    rules: [...rules.slice(0, -1), ...Array<string>(newRows).fill(line), rules.at(-1)!]
  }
}

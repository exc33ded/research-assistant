// Focus mode: fades the paragraphs around the one being written, and keeps its line in the middle.
import { EditorState, type Extension, RangeSetBuilder } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

const here = Decoration.line({ class: 'being-written' })

/** The lines from one empty line to the next. */
function paragraphAt({ doc, selection }: EditorState): { from: number; to: number } {
  let first = doc.lineAt(selection.main.head)
  let last = first
  while (first.number > 1 && first.text.trim() && doc.line(first.number - 1).text.trim()) first = doc.line(first.number - 1)
  while (last.number < doc.lines && last.text.trim() && doc.line(last.number + 1).text.trim()) last = doc.line(last.number + 1)
  return { from: first.from, to: last.to }
}

function markParagraph(view: EditorView): DecorationSet {
  const { from, to } = paragraphAt(view.state)
  const marks = new RangeSetBuilder<Decoration>()
  for (const line of view.viewportLineBlocks) if (line.from <= to && line.to >= from) marks.add(line.from, line.from, here)
  return marks.finish()
}

const fading = [
  // With a selection, the user is rearranging and needs to see everything.
  EditorView.editorAttributes.compute(['selection'], (state): Record<string, string> =>
    state.selection.main.empty ? { class: 'fading' } : {}
  ),
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = markParagraph(view)
      }
      update({ docChanged, selectionSet, viewportChanged, view }: ViewUpdate) {
        if (docChanged || selectionSet || viewportChanged) this.decorations = markParagraph(view)
      }
    },
    { decorations: (plugin) => plugin.decorations }
  )
]

/** Not after a click or a selection, where the text would move away from the mouse. */
const centering = EditorState.transactionExtender.of((tr) =>
  tr.isUserEvent('input') || tr.isUserEvent('delete') || (tr.isUserEvent('select') && !tr.isUserEvent('select.pointer') && tr.newSelection.main.empty)
    ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) }
    : null
)

export const focusMode = (fade: boolean, center: boolean): Extension => [fade ? fading : [], center ? centering : []]

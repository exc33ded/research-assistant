import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { texToWord } from '../src/main/word/word'
import { WORD_STYLES, type WordStyle } from '../src/shared/wordStyles'

const tex = readFileSync('tests/samples/rich.tex', 'utf8').replace(/\r\n/g, '\n')
const bib = readFileSync('tests/samples/rich.bib', 'utf8')
const readImage = (file: string) => (file === 'figures/bars.png' ? readFileSync('tests/samples/figures/bars.png') : null)

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const part = (bytes: Uint8Array, name: string) => strFromU8(unzipSync(bytes)[name])
/** What a reader sees, one paragraph a line. */
const visible = (xml: string) =>
  xml
    .replace(/<w:instrText[^]*?<\/w:instrText>/g, '')
    .replace(/<\/w:p>|<w:br\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(\w+);/g, (_, name) => ENTITIES[name])
    .replaceAll('\u00a0', ' ')
const wrap = (body: string, preamble = '') => `\\documentclass{article}\n${preamble}\n\\begin{document}\n${body}\n\\end{document}`

const STYLES = Object.keys(WORD_STYLES) as WordStyle[]

async function convert(source: string, style: WordStyle = 'ieee', entries = bib) {
  const { bytes, notes } = await texToWord(source, entries, style, readImage)
  const xml = part(bytes, 'word/document.xml')
  return { bytes, notes, xml, text: visible(xml) }
}

describe('citations', () => {
  // With another path, Word falls back to its default style when it updates the citations.
  it.each([
    ['ieee', '\\IEEE2006OfficeOnline.xsl'],
    ['apa', '\\APASixthEditionOfficeOnline.xsl'],
    ['chicago', '\\CHICAGO.XSL'],
    ['harvardAnglia', '\\HarvardAnglia2008OfficeOnline.xsl'],
    ['mla', '\\MLASeventhEditionOfficeOnline.xsl']
  ] as const)(
    'are live Word citations in the %s style',
    async (style, file) => {
      const { bytes, xml } = await convert(tex, style)
      expect(part(bytes, 'customXml/item1.xml')).toContain(`SelectedStyle="${file}"`)
      expect(xml).toMatch(/<w:citation\/>[^]*CITATION /)
      expect(xml).toMatch(/<w:bibliography\/>[^]*BIBLIOGRAPHY/)
    }
  )

  it.each([
    ['\\cite{knuth1984literate}', '[1]', '(Knuth, 1984)'],
    ['\\citet{knuth1984literate}', 'Knuth [1]', 'Knuth (1984)'],
    ['\\cite[p.~5]{knuth1984literate}', '[1, p. 5]', '(Knuth, 1984, p. 5)'],
    ['\\cite[pp.~5--7]{knuth1984literate}', '[1, pp. 5-7]', '(Knuth, 1984, pp. 5-7)'],
    ['\\citep[see][]{knuth1984literate}', 'see [1]', '(see Knuth, 1984)'],
    ['\\cite{KNUTH1984Literate}', '[1]', '(Knuth, 1984)'],
    ['\\citeauthor{hochreiter1997long}', 'Hochreiter and Schmidhuber', 'Hochreiter and Schmidhuber'],
    ['\\citealp{knuth1984literate}', '[1]', 'Knuth, 1984'],
    ['\\cite[Sec.~2]{knuth1984literate}', '[1], Sec. 2', '(Knuth, 1984, Sec. 2)'],
    ['\\cite{godel1931formal, knuth1984literate}', '[1, 2]', '(Gödel, 1931; Knuth, 1984)'],
    ['\\citeyearpar{knuth1984literate}', '[1]', '(1984)']
  ])('shows %s correctly before Word updates it', async (source, ieee, apa) => {
    const line = async (style: 'ieee' | 'apa') => (await convert(wrap(`X ${source} Y.`), style)).text.split('\n')[0]
    expect(await line('ieee')).toBe(`X ${ieee} Y.`)
    expect(await line('apa')).toBe(`X ${apa} Y.`)
  })

  it.each([
    ['\\cite{knuth1984literate}', '(Knuth 1984)', '(Knuth, 1984)', '(Knuth)'],
    ['\\citet{knuth1984literate}', 'Knuth (1984)', 'Knuth (1984)', 'Knuth'],
    ['\\citet[p.~5]{knuth1984literate}', 'Knuth (1984, 5)', 'Knuth (1984, p. 5)', 'Knuth (5)'],
    ['\\citet[see][Sec.~2]{knuth1984literate}', 'Knuth (see 1984, Sec. 2)', 'Knuth (see 1984, Sec. 2)', 'see Knuth, Sec. 2'],
    ['\\citealp{knuth1984literate}', 'Knuth 1984', 'Knuth, 1984', 'Knuth'],
    ['\\citealt[p.~5]{knuth1984literate}', 'Knuth 1984, p. 5', 'Knuth, 1984, p. 5', 'Knuth, p. 5'],
    ['\\citeyearpar{knuth1984literate}', '(1984)', '(1984)', '(1984)']
  ])('shows %s correctly in Chicago, Harvard and MLA', async (source, chicago, harvardAnglia, mla) => {
    for (const [style, expected] of Object.entries({ chicago, harvardAnglia, mla }) as [WordStyle, string][]) {
      const { text } = await convert(wrap(`X ${source} Y.`), style)
      expect(text.split('\n')[0], style).toBe(`X ${expected} Y.`)
      // It is in the list even when its label is plain text.
      expect(text, style).toMatch(/References\n[^]*Literate Programming/)
    }
  })

  it('tells two works of one author apart in MLA', async () => {
    const two = '@book{a, author={Baker, Anna}, title={The Art}, year=2010}\n@book{b, author={Baker, Anna}, title={The Oven}, year=2012}'
    const { text } = await convert(wrap('\\citet{a} and \\citet{b}.'), 'mla', two)
    expect(text.split('\n')[0]).toMatch(/^Baker \(.*The Art.*\) and Baker \(.*The Oven.*\)\.$/)
  })

  it('names the style, and explains what Harvard prints for a missing place', async () => {
    const entry = '@inproceedings{a, author={Baker, Anna}, title={T}, booktitle={Conf}, year=2010, doi={10.1/x}}'
    const { notes } = await convert(wrap('\\cite{a}'), 'harvardAnglia', entry)
    expect(notes).toContainEqual(expect.stringMatching(/^Word's Harvard style does not print .*DOI \(a\)/))
    expect(notes).toContainEqual(expect.stringContaining('s.l.:s.n.'))
    expect((await convert(wrap('\\cite{a}'), 'chicago', entry)).notes.join()).not.toMatch(/does not print|s\.l\./)
  })

  it('notes a work without a year and never leaves empty brackets', async () => {
    const undated = '@misc{nd, title={Some Page}, author={Smith, Jane}, howpublished={\\url{https://example.org}}}'
    for (const style of STYLES) {
      const { text, notes } = await convert(wrap('A \\citet[p.~3]{nd} B \\citeyearpar{nd}.'), style, undated)
      expect(text).not.toContain('()')
      expect(text, style).toMatch(/\b3\)|p\. 3/)
      expect(notes).toContainEqual(expect.stringMatching(/^"nd" has no year/))
    }
  })

  it.each([
    ['names from @string', '@string{nips = "Neural Systems"}\n@inproceedings{a, title={T}, booktitle=nips # " 30", year=2017}', 'in Neural Systems 30, 2017', '<b:BookTitle>Neural Systems 30<'],
    ['what crossref leaves out', '@inproceedings{a, title={T}, crossref={P}}\n@proceedings{p, title={Great Conf}, year=2020, doi={10.1/all}}', 'in Great Conf, 2020', '<b:Year>2020<'],
    ['~ and -- in an address', '@misc{a, title={T}, url={https://x.edu/{\\~{}}smith/a--b\\_c}}', 'https://x.edu/~smith/a--b_c', '<b:URL>https://x.edu/~smith/a--b_c<'],
    ['an address in another field', '@misc{a, title={T}, howpublished={At \\url{https://x.edu/~smith/a--b}}}', 'At https://x.edu/~smith/a--b', 'At https://x.edu/~smith/a--b<']
  ])('prints %s', async (_name, entries, shown, saved) => {
    const { bytes, xml, text } = await convert(wrap('\\cite{a}'), 'ieee', entries)
    expect(text).toContain(shown)
    expect(xml).not.toContain('10.1/all')
    expect(part(bytes, 'customXml/item1.xml')).toContain(saved)
  })

  it('says that the entry named in crossref is missing', async () => {
    const { notes } = await convert(wrap('\\cite{a}'), 'ieee', '@inproceedings{a, title={T}, year=2020, crossref={none}}')
    expect(notes).toContainEqual(expect.stringMatching(/^"a" takes details from "none", which is not in the bibliography/))
  })

  it('accepts unusual keys', async () => {
    const keys = ['DBLP:conf/nips/X17', "O'Neil+20", 'müller_2020', 'a&b<c']
    const entries = keys.map((key, i) => `@article{${key}, title={T${i} & <b>}, author={A${i}, B}, year={200${i}}, journal={J}}`)
    const { text } = await convert(wrap(keys.map((key) => `\\cite{${key}}`).join(' ')), 'ieee', entries.join('\n'))
    expect(text).toMatch(/^\[1\] \[2\] \[3\] \[4\]\n/)
  })
})

describe('nothing is lost', () => {
  it.each(STYLES)('keeps every word of the draft in the %s document or in a note', async (style) => {
    const { bytes, notes, text } = await convert(tex, style)
    const all = (text + visible(part(bytes, 'word/footnotes.xml')) + notes.join(' ')).normalize('NFC')
    const body = tex
      .slice(tex.indexOf('\\title'))
      .replace(/(?<!\\)%(?! not a comment).*/g, '')
      .replace(/\\(?:begin|end|label|ref|eqref|bibliographystyle|bibliography|includegraphics(?:\[[^\]]*\])?|cite\w*(?:\[[^\]]*\])*)\{[^}]*\}(?:\{[lcr|]*\}|\[\w+\])?/g, ' ')
      .replace(/\\[a-zA-Z]+/g, ' ')
    expect([...new Set(body.match(/[A-Za-z]{4,}/g))].filter((word) => !all.includes(word))).toEqual([])
  })

  it('says on which line of the draft something could not be converted', async () => {
    const line = tex.split('\n').findIndex((one) => one.includes('nobody1999missing')) + 1
    expect((await convert(tex)).notes).toContainEqual(expect.stringMatching(new RegExp(`^"nobody1999missing".*\\(line ${line}\\)$`)))
  })

  it('converts a draft that is cut off anywhere', async () => {
    for (let end = 0; end < tex.length; end += 97) await convert(tex.slice(0, end))
  }, 30_000)

  const authors = '\\title{T}\\subtitle{Sub}\\author[1]{Alice}\\author[2]{Bob}\\affil[1]{Uni X}\\institute{Lab \\and Office}'
  it.each([
    ['every author and place', '\\maketitle', 'T Sub Alice1 Bob2 1Uni X Lab Office', authors],
    ['the title without \\maketitle', 'Body', 'T Sub Alice1 Bob2 1Uni X Lab Office Body', authors],
    ['a table of authors', '\\maketitle', 'T Ada Uni X Bo Uni Y', '\\title{T}\\author{\\begin{tabular}{cc}Ada & Uni X\\\\Bo & Uni Y\\end{tabular}}'],
    ['the name of a link that is not a web address', '\\href{www.example.com}{our page}, \\href{a.pdf}{the \\emph{file}}', 'our page, the file'],
    ['brackets that are not options', '\\noindent [A] a \\hfill [B] {\\small [C] c} \\\\ [D] d \\\\[2pt] e', '[A] a [B] [C] c [D] d e'],
    ['the caption of a listing', '\\begin{lstlisting}[language=C, caption={Sort {it}, fast}, label=l]\n  int x; % y\n\\end{lstlisting}\\autoref{l}', 'Listing 1: Sort it, fast int x; % y Listing 1'],
    ['code that starts with a bracket', '\\begin{verbatim}[INFO] a\n\\newcommand{\\b}{c}\n\\end{verbatim}\\lstinline{x % 2} d', '[INFO] a \\newcommand{\\b}{c} x % 2 d'],
    ['text after \\multicolumn', '\\begin{tabular}{ll}\\multicolumn{2}{l}{A} more\\\\b & c\\end{tabular}', 'A more b c'],
    ['a draft that shows \\maketitle and \\title', '\\verb|\\maketitle| and \\verb|\\title{X}|', 'T \\maketitle and \\title{X}', '\\title{T}'],
    ['a draft that shows \\end{document}', '\\verb|\\end{document}| after', '\\end{document} after']
  ])('keeps %s', async (_name, body, expected, preamble = '') => {
    expect((await convert(wrap(body, preamble))).text.replace(/\s+/g, ' ').trim()).toBe(expected)
  })

  it('writes a footnote or citation in a footnote in brackets', async () => {
    const { bytes, xml } = await convert(wrap('A\\footnote{See \\footcite{knuth1984literate}\\footnote{and \\emph{this}} too.}'))
    expect(visible(part(bytes, 'word/footnotes.xml'))).toContain('See [1] (and this) too.')
    expect(xml).toContain('Literate Programming')
  })

  it.each([
    ['a title without its closing brace', '\\maketitle', /^\\title has no text in closed braces.*\(line 2\)$/, '\\title{T'],
    ['the address of a link that Word cannot use', '\\href{a.pdf}{b}', /"a\.pdf" is not a full web address/]
  ])('says that it left out %s', async (_name, body, expected, preamble = '') => {
    expect((await convert(wrap(body, preamble))).notes).toContainEqual(expect.stringMatching(expected))
  })

  // Each took from ten seconds to forever.
  it.each([
    ['spaces after \\newcommand', wrap('a', `\\newcommand\\a${' '.repeat(250)}x`)],
    ['spaces in an accent', wrap('\\maketitle', `\\title{\\'{${' '.repeat(4000)}\\x}}`)],
    ['the name of an environment', wrap(`\\begin{(a+)+b}\\begin{${'a'.repeat(27)}}`)],
    ['a very wide cell', wrap('\\begin{tabular}{l}\\multicolumn{1000000}{l}{a}\\end{tabular}')],
    ['a command that doubles', wrap('\\x{aaaaaaaa}', '\\newcommand{\\x}[1]{\\x{#1#1}}')],
    ['a command with many copies', wrap(`\\x{${'a'.repeat(50_000)}}`, `\\newcommand{\\x}[1]{${'#1'.repeat(50_000)}}`)],
    ['many unknown commands', wrap('\\foo{a}\n'.repeat(15_000))],
    ['many open equations and environments', wrap('\\[\\(\\begin{a}'.repeat(8000))],
    ['many open braces', wrap('{'.repeat(60_000))],
    ['a very long equation', wrap(`$${'x+'.repeat(20_000)}x$`)],
    ['deep nesting', wrap('{'.repeat(30_000) + 'a' + '}'.repeat(30_000))],
    ['deep lists', wrap('\\begin{itemize}\\item '.repeat(2000) + 'a' + '\\end{itemize}'.repeat(2000))]
  ])('is not held up by %s', async (_name, source) => {
    await expect(convert(source)).resolves.toBeTruthy()
  }, 5000)

  it('replaces the commands of the user in a long draft', async () => {
    const { text, notes } = await convert(wrap('\\% \\R \\& '.repeat(9000), '\\newcommand{\\R}{real}\\providecommand{\\S}{s}'))
    expect(text.match(/real/g)).toHaveLength(9000)
    expect(notes).toEqual([])
  })

  it.each([
    ['nothing', ''],
    ['no preamble', 'No preamble at all.'],
    ['control characters', wrap('a\u0000b\u0008c \uD800 d \uFFFF e')],
    ['endless macros', wrap('\\a and \\b', '\\newcommand{\\a}{\\a}\\newcommand{\\b}{x\\b}')],
    ['open braces', wrap('a } b { c \\textbf{open')],
    ['open maths', wrap('costs $5 and \\(x and \\[ y')],
    ['an open list', wrap('\\begin{itemize}\\item one')],
    ['bad addresses', wrap('\\url{not a url} \\href{http://a b/<>"&x=1}{l} \\url{https://x.org/?a=1\\&b=%20}')],
    ['empty citations', wrap('\\cite{} \\cite{,knuth1984literate,,}')],
    ['an odd name', wrap('\\begin{tab[le}x\\end{tab[le}')],
    ['a title in itself', wrap('\\maketitle a}', '\\title{\\maketitle\\maketitle')],
    ['an entry without a key', wrap('\\nocite{*}'), '@article{, title={A}}\n@article{b, title={B}}'],
    ['keys that differ in their apostrophe', wrap("\\cite{O'N,O’N}"), "@misc{O'N, title={A}}\n@misc{O’N, title={B}}"],
    ['broken tables', wrap('\\begin{tabular}{ll}a&b\\\\c\\end{tabular}\\begin{tabular}{}\\end{tabular}')]
  ])('does not fail on %s', async (_name, source, entries = bib) => {
    await expect(convert(source, 'ieee', entries)).resolves.toBeTruthy()
  })
})

describe('structure', () => {
  it('leaves out comments without joining or splitting paragraphs', async () => {
    const { text } = await convert(wrap('one % c\ntwo\n% whole line\nthree % c\n\nfour 5\\% six'))
    expect(text).toMatch(/^one two three\nfour 5% six\n/)
  })

  it('numbers references as LaTeX does', async () => {
    const source = wrap(
      `\\section{A}\\label{s}\\begin{theorem}\\label{t}X.\\end{theorem}\\begin{lemma}\\label{l}Y.\\end{lemma}
\\begin{enumerate}\\item one\\item\\label{i} two\\begin{enumerate}\\item\\label{j} three\\end{enumerate}\\end{enumerate}
\\subsection{B}\\label{u}\\begin{equation}x\\label{e}\\end{equation}\\begin{table}\\caption{C\\label{c}}\\end{table}
R: \\ref{s} \\ref{t} \\ref{l} \\ref{i} \\ref{j} \\ref{u} \\ref{e} \\eqref{e} \\autoref{c} \\cref{l}.`,
      '\\newtheorem{theorem}{Theorem}\\newtheorem{lemma}[theorem]{Lemma}'
    )
    expect((await convert(source)).text).toContain('R: 1 1 2 2 2a 1.1 1 (1) Table 1 Lemma 2.')
  })

  it.each([
    ['theorems by section', '\\section{A}\\begin{t}a\\end{t}\\section{B}\\begin{t}b\\end{t}\\begin{l}c\\label{x}\\end{l}', 'A Theorem 1.1. a B Theorem 2.1. b Lemma 2.2. c 2.2'],
    ['theorems without a number', '\\begin{r}a\\end{r}\\begin{t}b\\label{x}\\end{t}', 'Remark. a Theorem 0.1. b 0.1'],
    ['a list that starts later', '\\begin{enumerate}[start=5]\\item a\\item[x] b\\item\\label{x} c\\end{enumerate}', 'a x b c 6'],
    ['deep lists', `${'\\begin{enumerate}\\item a\\item b'.repeat(4)}\\label{x}${'\\end{enumerate}'.repeat(4)}`, 'a b a b a b a b 2(b)iiB'],
    ['a list in bullets', '\\begin{itemize}\\item a\\begin{enumerate}\\item b\\item\\label{x} c\\end{enumerate}\\end{itemize}', 'a b c 2']
  ])('numbers %s as LaTeX does', async (_name, body, expected) => {
    const theorems = '\\newtheorem{t}{Theorem}[section]\\newtheorem{l}[t]{Lemma}\\newtheorem*{r}{Remark}'
    expect((await convert(wrap(`${body} \n\n\\ref{x}`, theorems))).text.replace(/\s+/g, ' ').trim()).toBe(expected)
  })

  it('gives Word the first number and the kind of number of a list', async () => {
    const { bytes, notes } = await convert(wrap('\\begin{itemize}\\item\\begin{enumerate}[start=5]\\item a\\end{enumerate}\\end{itemize}\\begin{enumerate}[series=a]\\item a\\end{enumerate}'))
    expect(part(bytes, 'word/numbering.xml')).toMatch(/<w:lvl w:ilvl="1"[^>]*><w:start w:val="5"\/><w:numFmt w:val="decimal"\/>[^]*?w:val="%2\."/)
    expect(notes).toEqual([expect.stringMatching(/^The list setting "series=a" was left out.*\(line 4\)$/)])
  })

  it.each([
    ['label=(\\alph*)', 'lowerLetter', '(%1)', '(a)'],
    ['(A), start=3', 'upperLetter', '(%1)', '(C)'],
    ['label=\\textbf{Step \\arabic*:}', 'decimal', 'Step %1:', 'Step 1:'],
    ['resume', 'decimal', '%1.', '3']
  ])('numbers a list with [%s] in Word too', async (settings, format, text, reference) => {
    const { bytes, text: seen, notes } = await convert(
      wrap(`\\begin{enumerate}\\item x\\item y\\end{enumerate}\\begin{enumerate}[${settings}]\\item\\label{a} b\\end{enumerate}See \\ref{a}.`)
    )
    const own = part(bytes, 'word/numbering.xml').split('<w:abstractNum ').findLast((list) => list.includes(`<w:lvlText w:val="${text}"/>`))
    expect(own).toMatch(new RegExp(`<w:start w:val="${settings.includes('start') || settings === 'resume' ? 3 : 1}"/><w:numFmt w:val="${format}"/>`))
    expect(seen).toContain(`See ${reference}.`)
    expect(notes).toEqual([])
  })
  it('uses the marks and terms of other lists', async () => {
    const { bytes, xml, text } = await convert(wrap('\\begin{itemize}[label=--]\\item a\\end{itemize}\\begin{description}\\item[T{]}] b\\end{description}'))
    expect(part(bytes, 'word/numbering.xml')).toMatch(/<w:numFmt w:val="bullet"\/><w:lvlText w:val="–"\/>/)
    expect(xml).toMatch(/<w:b\/>(?:(?!<\/w:r>)[^])*T/)
    expect(text).toContain('T] b')
  })
  it('places paragraphs, starts pages and lists the contents', async () => {
    const { xml, text, notes } = await convert(
      wrap('\\tableofcontents\\section{One}\\begin{flushright}a\\end{flushright}\\newpage\\begin{flushleft}b\\end{flushleft}\\clearpage\\begin{tabular}{l}c\\end{tabular}')
    )
    const paragraphs = xml.split('<w:p>').filter((paragraph) => /<w:t[ >]/.test(paragraph) || paragraph.includes('pageBreakBefore'))
    const find = (text: string) => paragraphs.find((paragraph) => paragraph.includes(`>${text}</w:t>`))!
    expect(find('a')).toMatch(/<w:jc w:val="(?:right|end)"\/>/)
    expect(find('b')).toMatch(/<w:pageBreakBefore\/>[^]*<w:jc w:val="(?:left|start)"\/>/)
    expect(xml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2)
    expect(xml).toMatch(/<w:instrText[^>]*>[^<]*TOC/)
    expect(text).toMatch(/Contents\n[^]*One/)
    expect(notes).toEqual([])
  })

  /** Only the start of the file, which holds the size. */
  const image = (width: number, height: number) => {
    const png = Buffer.from(readFileSync('tests/samples/figures/bars.png'))
    png.writeUInt32BE(width, 16)
    png.writeUInt32BE(height, 20)
    return png
  }
  it.each([
    ['height=1in', 1000, 2000, 48, 96],
    ['width=1in, height=1in', 1000, 2000, 96, 96],
    ['width=1in,height=1in,keepaspectratio', 1000, 2000, 48, 96],
    ['width=.5\\linewidth', 1000, 500, 312, 156],
    ['', 1000, 4000, 216, 864],
    ['width=.\\textwidth', 100, 50, 100, 50],
    ['width=0cm,scale=.', 100, 50, 100, 50]
  ])('gives a figure with [%s] its size', async (settings, width, height, ...expected) => {
    const { bytes } = await texToWord(wrap(`\\includegraphics[${settings}]{a.png}`), '', 'ieee', () => image(width, height))
    const size = /<wp:extent cx="([^"]*)" cy="([^"]*)"/.exec(part(bytes, 'word/document.xml'))!.slice(1)
    expect(size.map((emu) => Math.round(Number(emu) / 9525))).toEqual(expected)
  })

  it('looks for figures where \\graphicspath says, and names what it did not find', async () => {
    const asked: string[] = []
    const { notes } = await texToWord(wrap('\\includegraphics{b.png}', '\\graphicspath{{figures/}{img/}}'), '', 'ieee', (file) => (asked.push(file), image(0, 5)))
    expect([...new Set(asked)]).toEqual(['b.png', 'figures/b.png', 'img/b.png'])
    asked.length = 0
    await texToWord(wrap('\\includegraphics{b.png}', `\\graphicspath{${'{a/}'.repeat(5000)}}`), bib, 'ieee', (name) => (asked.push(name), null))
    expect(asked.length).toBeLessThan(100)
    expect(notes).toEqual([expect.stringContaining('b.png was not included')])
  })

  it('uses names for bookmarks that Word accepts', async () => {
    const { xml } = await convert(wrap(`\\begin{researchquestion}\\label{q}a\\end{researchquestion}\\begin{enumerate}\\item\\label{a}\\label{b} c\\end{enumerate}\\ref{q}\\ref{a}\\ref{b}`, '\\newtheorem{researchquestion}{Research Question}'))
    const names = [...xml.matchAll(/<w:bookmarkStart[^>]*w:name="([^"]*)"/g)].map(([, name]) => name)
    expect(names).toHaveLength(3)
    expect(new Set(names).size).toBe(3)
    for (const name of names) expect(name).toMatch(/^\w{1,40}$/)
  })

  it.each([
    ['f\\left(x\\right)=\\frac12', 'f(x)=12'], ['\\left|x\\right|+a', '|x|+a'], ['g^{\\prime\\prime}(x)', 'g′′(x)'], ['a\\mathbf{w}+y', 'aw+y'],
    ['\\int_{}^{}dx', '∫dx'], ['x\\in\\mathbb{R}', 'x∈𝔻R'], ['\\hat{x}=\\bar{y}', 'x=y'], ['\\vec{z}', 'z'], ['\\text{if }x>0', 'if x>0'],
    ['\\begin{bmatrix}a & b\\\\ c & \\end{bmatrix}', '[abc]'], ['\\begin{cases}1 & x>0\\\\ 0 & \\text{else}\\end{cases}', '{1x>00else'],
    ['\\begin{aligned}y & =x+1\\\\ & =2\\end{aligned}', 'y&=x+1&=2'], ['\\partial\\nabla\\cdots', '∂∇⋯'], ['\\operatorname{argmax}_{x}', 'argmaxx'], ['a\\ne b\\le c', 'a≠b≤c']
  ])('keeps the formula %s', async (latex, shown) => {
    const { xml, notes } = await convert(wrap(`A $${latex}$ b.`))
    // Brackets, large signs and double letters are properties. In a list of equations, `&` is where Word aligns them.
    const math = /<m:oMath>[^]*?<\/m:oMath>/.exec(xml)![0]
      .replace(/<m:(?:begChr|chr) m:val="([^"]*)"\/>/g, '$1')
      .replace(/<m:d>(?:(?!<m:d>)[^])*?<m:endChr m:val="([^"]*)"\/>(?:(?!<m:d>)[^])*?<\/m:d>/g, '$&$1')
      .replace(/<m:scr m:val="double-struck"\/>/g, '𝔻')
    expect(visible(math).replace(/[\u200b\u0302\u0304\u0305\u20d7]/g, '')).toBe(shown)
    expect(notes).toEqual([])
  })

  it('writes a table with many columns smaller, so that Word does not break its numbers', async () => {
    const table = (count: number) => `\\begin{tabular}{${'r'.repeat(count)}}${Array(count).fill('27.31').join('&')}\\end{tabular}`
    expect((await convert(wrap(table(13)))).xml.match(/<w:sz w:val="14"\/>/g)).toHaveLength(13)
    expect((await convert(wrap(table(6)))).xml).not.toContain('w:val="14"')
  })
  it('does not report the centering of figures and tables, which stay in the middle', async () => {
    const figure = '\\begin{figure}\\centering\\includegraphics{figures/bars.png}\\caption{A}\\end{figure}\\begin{table}\\centering\\caption{B}\\smallskip\\begin{adjustbox}{max width=\\linewidth}\\begin{tabular}{l>{\\raggedright\\arraybackslash}p{0.5\\linewidth}}a & b\\end{tabular}\\end{adjustbox}\\end{table}'
    expect((await convert(wrap(`${figure} Text.`))).notes).toEqual([])
    expect((await convert(wrap('{\\centering Text.}'))).notes).toEqual([expect.stringContaining('\\centering')])
  })

  it('makes equations, headings, tables and figures that Word can edit', async () => {
    const { bytes, xml } = await convert(tex)
    for (const mark of ['<m:oMath>', 'w:val="Heading1"', '<w:tbl>', '<w:drawing>']) expect(xml).toContain(mark)
    // Needed for Word to lay out what docx writes. See finish().
    expect(xml).not.toContain('<m:eqArr><m:e>')
    expect(part(bytes, 'word/numbering.xml')).not.toContain('w:lvlOverride')
  })
})

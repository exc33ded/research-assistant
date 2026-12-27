import { describe, expect, it } from 'vitest'
import { makeKey, mergeBib, parseBib, setKey, protectTitle } from '../src/shared/bibtex'
import { isSameTitle, titleSimilarity } from '../src/shared/title'

const BERT_TITLE = 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding'

describe('parseBib', () => {
  it('reads nested braces, quotes, bare values and joined strings', () => {
    const raw = `@Article{knuth:84,
  title = {The {\\TeX} {B}ook, with a } # "second {"}part{"}",
  Author = "Donald E. Knuth",
  year = 1984, month = jun
}`
    const [entry, ...rest] = parseBib(`some notes\n${raw}\ntrailing`)
    expect(rest).toEqual([])
    expect(entry).toEqual({
      type: 'article',
      key: 'knuth:84',
      raw,
      fields: {
        title: 'The {\\TeX} {B}ook, with a second {"}part{"}',
        author: 'Donald E. Knuth',
        year: '1984',
        month: 'jun',
      },
    })
  })

  it('reads several entries on one line and the single-line form doi.org returns', () => {
    const entries = parseBib(' @misc{a, title={A}, month=May } @book(b, title="B (second)", year={2001})')
    expect(entries.map(({ key, fields }) => [key, fields.title])).toEqual([['a', 'A'], ['b', 'B (second)']])
    expect(entries[0].raw).toBe('@misc{a, title={A}, month=May }')
  })

  it('does not report comments, strings and preambles as entries', () => {
    const text = '@comment{@misc{hidden, title={x}}}\n@string{acl = "ACL"}\n@preamble{"\\newcommand{\\x}{y}"}\n@misc{a, title={A}}'
    expect(parseBib(text).map(({ key }) => key)).toEqual(['a'])
  })

  it('replaces the names that @string defines, and keeps the entry as it is written', () => {
    const raw = '@misc{a, title=ACL # { 20}, note={acl}, month=jun, publisher=toString}'
    const [entry] = parseBib(`@string{long = "Association"}\n@STRING(acl = long # " for CL")\n${raw}`)
    expect(entry.fields).toEqual({ title: 'Association for CL 20', note: 'acl', month: 'jun', publisher: 'toString' })
    expect(entry.raw).toBe(raw)
  })

  it('survives malformed text and still finds the good entries', () => {
    expect(parseBib('@misc{broken, title={x}\n@misc{good, title={y}}\n@article{cut, title={z').map(({ key }) => key)).toEqual(['good'])
    for (const text of ['', '@', '@misc', '@misc{', '@misc{}', '@misc{a}', '@misc{a, title=', '@misc{a, title="x}', '}}{{ @x{', `@string{s="ab"}${'@string{s=s # s}'.repeat(60)}@misc{a, title=s}`]) {
      expect(() => parseBib(text)).not.toThrow()
    }
  })
})

describe('setKey', () => {
  it('replaces only the key', () => {
    expect(setKey('@misc{old, note={old, @misc{old,}}}', 'n$1ew')).toBe('@misc{n$1ew, note={old, @misc{old,}}}')
    expect(setKey('@misc{https://doi.org/10.1002/(SICI)1097, year={1998}}', 'k')).toBe('@misc{k, year={1998}}')
    expect(setKey(' @misc{\n  old ,\n  year=1998}', 'k')).toBe(' @misc{\n  k ,\n  year=1998}')
  })
})

describe('makeKey', () => {
  it('uses surname, year and the first meaningful word', () => {
    expect(makeKey(['Jacob Devlin', 'Ming-Wei Chang'], '2019', BERT_TITLE, [])).toBe('devlin2019bert')
    expect(makeKey(['Devlin, Jacob'], '2019', 'On the Use of an Idea', [])).toBe('devlin2019use')
    expect(makeKey(['John Smith Jr.'], '2019-05', 'Towards <i>E. coli</i>', [])).toBe('smith2019e')
  })

  it('folds accents', () => {
    expect(makeKey(['Jörg Müller'], '2020', 'Émile', [])).toBe('muller2020emile')
    expect(makeKey(['Søren Łukasiewicz-Ægir'], '2020', 'Logic', [])).toBe('lukasiewiczaegir2020logic')
    expect(makeKey(['M{\\"u}ller, J.'], '2020', 'Logic', [])).toBe('muller2020logic')
  })

  it('works without an author, year or title', () => {
    expect(makeKey([], '2020', 'The Report', [])).toBe('anon2020report')
    expect(makeKey(['李雷'], '', 'Logic', [])).toBe('anonlogic')
    expect(makeKey([], '', '', [])).toBe('anon')
  })

  it('adds a letter when the key is taken in any letter case', () => {
    expect(makeKey(['J Devlin'], '2019', 'BERT', ['Devlin2019BERT'])).toBe('devlin2019berta')
    expect(makeKey(['J Devlin'], '2019', 'BERT', ['devlin2019bert', 'devlin2019berta'])).toBe('devlin2019bertb')
  })
})

describe('mergeBib', () => {
  const user = `% my notes: 100% mine @home
@string{acl = "ACL"}

@Article{Mine:1,
   title =   "Odd   spacing {kept}",
\tyear=1999 }   % keep this
@comment{jabref-meta: x}
`
  const bert = { key: 'devlin2019bert', bibtex: '@misc{devlin2019bert, title={BERT}}' }
  const gpt = { key: 'brown2020language', bibtex: '@misc{brown2020language, title={GPT-3}}' }

  it('adds entries after the text the user wrote', () => {
    expect(mergeBib(user, [bert, gpt], [])).toBe(`${user}\n${bert.bibtex}\n\n${gpt.bibtex}\n`)
    expect(mergeBib('', [bert], [])).toBe(`${bert.bibtex}\n`)
  })

  it('changes nothing when run again', () => {
    const once = mergeBib(user, [bert, gpt], [])
    expect(mergeBib(once, [bert, gpt], [bert.key, gpt.key])).toBe(once)
  })

  it('updates an entry in place', () => {
    const before = `${bert.bibtex}\n\n${user}`
    const updated = { key: bert.key, bibtex: '@misc{devlin2019bert, title={$& BERT}}' }
    expect(mergeBib(before, [updated], [bert.key])).toBe(`${updated.bibtex}\n\n${user}`)
  })

  it('removes entries the app no longer owns and nothing else', () => {
    const before = `${bert.bibtex}\r\n\r\n  ${user}\n${gpt.bibtex}\n`
    expect(mergeBib(before, [gpt], [bert.key, gpt.key])).toBe(`  ${user}\n${gpt.bibtex}\n`)
    expect(mergeBib(before, [], [bert.key, gpt.key])).toBe(`  ${user}\n`)
  })

  it("leaves the user's own entry alone when its key is also ours", () => {
    const own = '@article{Devlin2019BERT, note={typed by hand}}\n'
    expect(mergeBib(own, [bert, gpt], [])).toBe(`${own}\n${gpt.bibtex}\n`)
  })
})

describe('titles', () => {
  it('ignores case, punctuation, accents, markup and line breaks', () => {
    expect(isSameTitle(BERT_TITLE, 'BERT Pre-training of Deep\nBidirectional Transformers for Lan-\nguage Understanding.')).toBe(true)
    expect(isSameTitle('Growth of <i>Escherichia coli</i> in H<sub>2</sub>O &amp; Salt', '{G}rowth of \\textit{Escherichia coli} in H₂O and salt')).toBe(true)
    expect(isSameTitle('Schr{\\"o}dinger\\\'s e\ufb03cient caf\\\'{e}', 'Schrödinger’s efficient café')).toBe(true)
  })

  it('rejects near misses', () => {
    const spectrum = 'Spectrum-BERT: Pre-training of Deep Bidirectional Transformers for Spectral Classification of Chinese Liquors'
    expect(isSameTitle(BERT_TITLE, spectrum)).toBe(false)
    expect(titleSimilarity(BERT_TITLE, spectrum)).toBeLessThan(0.9)
    expect(isSameTitle('Deep Learning, Part I', 'Deep Learning, Part II')).toBe(false)
    expect(isSameTitle('', '')).toBe(false)
    expect(titleSimilarity('', BERT_TITLE)).toBe(0)
    expect(titleSimilarity(BERT_TITLE, BERT_TITLE.toUpperCase())).toBe(1)
  })
})

it.each([
  ['BERT: Pre-Training of Deep Models', '{BERT}: Pre-Training of Deep Models'],
  ['ImageNet and GPT-4 for S2ST', '{ImageNet} and {GPT}-4 for {S2ST}'],
  ['Already {BERT} and \\textit{E. coli}', 'Already {BERT} and \\textit{E. coli}'],
  ['A STUDY OF BERT', 'A STUDY OF BERT']
])('protects names in the title: %s', (title, expected) => {
  const entry = (t: string) => `@article{x, booktitle={On BERT}, title={${t}}, year={2019}}`
  expect(protectTitle(entry(title))).toBe(entry(expected))
})

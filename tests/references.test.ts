import { expect, it } from 'vitest'
import { referenceOf } from '../src/main/references'
import { parseBib } from '../src/shared/bibtex'

const read = (fields: string) => referenceOf(parseBib(`@misc{key, ${fields}}`)[0])

it('shows an entry without a PDF as a reader knows it', () => {
  expect(read('title = {{LoRA}: Low-Rank Adaptation}, author = {Edward J. Hu and Shen, Yelong and others}, year = {2021}, eprint = {2106.09685}, archivePrefix = {arXiv}')).toEqual({
    key: 'key', name: 'Hu 2021', title: 'LoRA: Low-Rank Adaptation', authors: ['Edward J. Hu', 'Yelong Shen'], year: '2021', url: 'https://arxiv.org/abs/2106.09685'
  })
  expect(read('title = {T}, author = {{Meta AI}}, date = {2024-05-01}, doi = {10.1/a}, url = {https://a.b}')).toMatchObject({ name: 'Meta AI 2024', url: 'https://doi.org/10.1/a' })
  expect(read('title = {Only a title}')).toMatchObject({ name: 'Only a title', authors: [], year: '', url: '' })
  expect(read('note = {x}')).toMatchObject({ name: 'key', title: 'key' })
  // The file may come from someone else.
  expect(read('title = {T}, url = {javascript:alert(1)}').url).toBe('')
})

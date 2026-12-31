import { expect, it } from 'vitest'
import { pickLabel, RDFS_LABEL } from './pickLabel'

const PATIENT = 'http://nf-osi.github.com/terms#individual/JH-2-002'

it('prefers rdfs:label, then a name-like property, then the end of the IRI', () => {
  const label = { predicate: RDFS_LABEL, value: 'Label' }
  const symbol = {
    predicate: 'http://nf-osi.github.com/terms#geneSymbol',
    value: 'NF1',
  }
  const id = {
    predicate: 'http://nf-osi.github.com/terms#individualID',
    value: 'ID-1',
  }

  expect(pickLabel(PATIENT, [id, symbol, label])).toBe('Label')
  expect(pickLabel(PATIENT, [id, symbol])).toBe('NF1')
  expect(pickLabel(PATIENT, [id])).toBe('ID-1')
  expect(pickLabel(PATIENT, [])).toBe('JH-2-002')
})

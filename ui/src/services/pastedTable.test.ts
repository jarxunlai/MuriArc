import { describe, expect, it } from 'vitest'
import { pastedTableCsv } from './pastedTable'

describe('pasted table import', () => {
  it('preserves numeric identifiers, empty fields, commas, quotes and literal line breaks', () => {
    expect(pastedTableCsv('\uFEFFdisplay_id\tstrain\tcage\r\n001\t"one, ""two""\nthree"\t\r\n'))
      .toBe('display_id,strain,cage\r\n001,"one, ""two""\nthree",\r\n')
  })
  it('preserves measurement precision and normalizes line endings', () => {
    expect(pastedTableCsv('display_id,value\r001,0.00')).toBe('display_id,value\r\n001,0.00\r\n')
  })
  it.each(['', 'A\tB', 'A\tB\nC', 'A,B\n"x",1,2', 'A,B\n"x', 'A,B\n"x"y,3', 'bad\0\nx'])(
    'blocks malformed input %j before uploading', raw => expect(() => pastedTableCsv(raw)).toThrow(),
  )
  it('bounds multibyte clipboard input by bytes', () => {
    expect(() => pastedTableCsv('编号\n' + '甲'.repeat(710000))).toThrow('2 MiB')
  })
})

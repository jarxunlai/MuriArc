import { describe, expect, it } from 'vitest'
import { aiSourceAccept, aiSourceValidationError, isAiSourceImage, isPrivateImageType, privateImageAccept } from './aiFiles'

describe('AI file format contracts', () => {
  it('keeps the source picker and staging rules in agreement, including exact size limits', () => {
    expect(aiSourceAccept).toBe('.xlsx,.csv,.tsv,.txt,.md,.json,.pdf,.png,.jpg,.jpeg,.tif,.tiff')
    for (const extension of aiSourceAccept.split(',')) {
      expect(aiSourceValidationError({ name: `input${extension.toUpperCase()}`, size: 32 * 1024 * 1024 })).toBeUndefined()
    }
    expect(aiSourceValidationError({ name: 'image.gif', size: 1 })).toContain('不支持')
    expect(aiSourceValidationError({ name: 'empty.txt', size: 0 })).toBe('文件为空')
    expect(aiSourceValidationError({ name: 'large.png', size: 32 * 1024 * 1024 + 1 })).toContain('32 MiB')
  })

  it.each([
    ['IMAGE/TIFF; version=6', 'scan.txt', true],
    ['text/plain', 'scan.png', false],
    ['application/octet-stream', 'scan.JPEG', true],
    ['', 'scan.TIF', true],
    ['', 'scan.webp', false],
    ['image/gif', 'scan.gif', false],
  ])('classifies source media %s with name %s as image=%s', (mediaType, fileName, expected) => {
    expect(isAiSourceImage({ mediaType, fileName })).toBe(expected)
  })

  it('keeps private image formats distinct from source formats', () => {
    expect(privateImageAccept).toBe('image/jpeg,image/png,image/webp,image/gif')
    for (const type of privateImageAccept.split(',')) expect(isPrivateImageType(type.toUpperCase())).toBe(true)
    expect(isPrivateImageType('image/tiff')).toBe(false)
    expect(isPrivateImageType('application/octet-stream')).toBe(false)
  })
})

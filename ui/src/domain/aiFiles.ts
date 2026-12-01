// AI source documents and private provider images have different format contracts.
// These checks are UI feedback only; the receiving runtime validates actual bytes.
const sourceImageFormats = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/tiff': ['tif', 'tiff'],
}
const sourceImageMediaTypes = new Set(Object.keys(sourceImageFormats))
const sourceImageExtensions = new Set(Object.values(sourceImageFormats).flat())
// Keep the same order in the native file picker across runtimes.
const sourceExtensions = ['xlsx', 'csv', 'tsv', 'txt', 'md', 'json', 'pdf', ...sourceImageExtensions]
export const aiSourceAccept = sourceExtensions.map((extension) => `.${extension}`).join(',')

function extensionOf(fileName: string): string {
  return fileName.split('.').at(-1)?.toLowerCase() ?? ''
}

export function aiSourceValidationError(file: Pick<File, 'name' | 'size'>): string | undefined {
  if (!sourceExtensions.includes(extensionOf(file.name))) {
    return '不支持此格式。可使用 XLSX、CSV、TSV、TXT、MD、JSON、PDF、PNG、JPEG 或 TIFF'
  }
  if (file.size <= 0) return '文件为空'
  if (file.size > 32 * 1024 * 1024) return '单个文件不能超过 32 MiB'
}

export function isAiSourceImage(source: { mediaType: string; fileName: string }): boolean {
  const mediaType = source.mediaType.split(';', 1)[0].trim().toLowerCase()
  if (mediaType && mediaType !== 'application/octet-stream') return sourceImageMediaTypes.has(mediaType)
  return sourceImageExtensions.has(extensionOf(source.fileName))
}

const privateImageMediaTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const privateImageAccept = privateImageMediaTypes.join(',')
export function isPrivateImageType(type: string): boolean {
  return privateImageMediaTypes.includes(type.toLowerCase())
}

// The chat and data-entry composers accept provider-portable images. The private
// library also stores larger images and must not inherit this staging limit.
export const MAX_PORTABLE_AI_IMAGE_BYTES = 10 * 1024 * 1024

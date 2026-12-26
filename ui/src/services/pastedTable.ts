/** Convert spreadsheet clipboard TSV to CSV without parsing numbers, dates or
 * leading zeros. Domain validation stays in the standard import preview. */
export function pastedTableCsv(source: string): string {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!text.trim()) throw new Error('请先粘贴表头和数据行')
  if (text.includes('\0')) throw new Error('表格中包含无效字符，请检查源数据')
  if (new Blob([text]).size > 2 * 1024 * 1024) {
    throw new Error('粘贴内容超过 2 MiB，请改用 CSV 或 XLSX 文件')
  }
  const firstLine = text.slice(0, text.indexOf('\n') < 0 ? text.length : text.indexOf('\n'))
  const delimiter = firstLine.includes('\t') ? '\t' : ','
  const lines: string[] = []
  let cells: string[] = []
  let value = ''
  let quoted = false
  let closed = false
  let columns = 0
  const finishCell = () => {
    cells.push(/[",\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value)
    value = ''
    closed = false
  }
  for (let i = 0; i <= text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char == null) throw new Error(`第 ${lines.length + 1} 行的引号未闭合`)
      if (char !== '"') value += char
      else if (text[i + 1] === '"') { value += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (char === delimiter) {
      finishCell()
    } else if (char === '\n' || char == null) {
      if (char == null && !cells.length && !value && !closed) break
      finishCell()
      if (!lines.length) columns = cells.length
      if (cells.length !== columns) {
        throw new Error(`第 ${lines.length + 1} 行有 ${cells.length} 列，表头有 ${columns} 列，请检查空白或分隔符`)
      }
      lines.push(cells.join(','))
      cells = []
    } else if (closed) {
      throw new Error(`第 ${lines.length + 1} 行的引号后有多余字符`)
    } else if (char === '"' && !value) {
      quoted = true
    } else {
      value += char
    }
  }
  if (lines.length < 2) throw new Error('请同时粘贴表头和至少一行数据')
  const csv = lines.join('\r\n') + '\r\n'
  if (new Blob([csv]).size > 2 * 1024 * 1024) throw new Error('转换后的表格超过 2 MiB，请改用文件导入')
  return csv
}

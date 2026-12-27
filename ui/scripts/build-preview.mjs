import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// A separate, explicitly demo-only target. Never write into the server's dist.
const root = fileURLToPath(new URL('../', import.meta.url))
const destination = resolve(process.argv[2] || join(root, 'preview'))
const filename = join(destination, 'MuriArc-Preview.html')
const brand = JSON.parse(await readFile(join(root, '../branding/brand.json'), 'utf8'))
const png = async path => 'data:image/png;base64,' + (await readFile(join(root, 'public', path))).toString('base64')
// The generated install icon is sufficient for the 44px navigation mark.
const logo = await png('pwa-192.png')
const favicon = await png('favicon-32.png')

process.env.VITE_MURIARC_GATEWAY = 'demo'
const built = await build({
  root, mode: 'production', base: './', envDir: false,
  build: {
    write: false, copyPublicDir: false, sourcemap: false, cssCodeSplit: false,
    modulePreload: false, rolldownOptions: { output: { codeSplitting: false } },
  },
})
const output = [built].flat().flatMap(result => result.output)
const chunks = output.filter(file => file.type === 'chunk')
const styles = output.filter(file => file.fileName.endsWith('.css'))
const entry = chunks[0]
if (chunks.length !== 1 || !entry.isEntry || entry.imports.length || entry.dynamicImports.length
    || styles.length !== 1 || output.some(file => ![entry, styles[0]].includes(file) && file.fileName !== 'index.html')) {
  throw new Error('Preview must contain exactly one self-contained module and one stylesheet.')
}
if (!entry.code.includes(brand.logoMarkPath) || !entry.code.includes('浏览器演示数据')) {
  throw new Error('Expected brand and demo transport in the preview.')
}
const script = entry.code.replaceAll(brand.logoMarkPath, logo).replace(/<\/script/gi, '<\\/script').replaceAll('\r\n', '\n')
const css = String(styles[0].source)
if (/<\/style/i.test(css) || /@import\b|url\(\s*['"]?(?!data:)[a-z./]/i.test(css)) {
  throw new Error('Unexpected external or unsafe preview CSS.')
}
const digest = createHash('sha256').update(script).digest('base64')
const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${brand.primaryColor}">
<link rel="icon" href="${favicon}">
<title>${brand.productName} · 离线交互预览</title>
<style>${css}</style>
</head>
<body>
<div id="app"><p>正在加载演示数据。请用浏览器打开此文件并允许 JavaScript。</p></div>
<script type="module">${script}</script>
</body>
</html>
`
await mkdir(dirname(filename), { recursive: true })
await writeFile(filename, html, 'utf8')
console.log(`Offline demo ready: ${filename} (${Buffer.byteLength(html)} bytes)`)

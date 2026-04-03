const fs = require('fs')
const path = require('path')

const dist = path.join(process.cwd(), 'dist')
const indexHtml = path.join(dist, 'index.html')
const outHtml = path.join(dist, 'texttool.html')

if (!fs.existsSync(indexHtml)) {
  console.error('dist/index.html not found. Run `npm run build:html` first.')
  process.exit(1)
}

fs.copyFileSync(indexHtml, outHtml)
console.log('wrote', outHtml)


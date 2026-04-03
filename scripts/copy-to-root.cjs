const fs = require('fs')
const path = require('path')

const distHtml = path.join(process.cwd(), 'dist', 'texttool.html')
const rootHtml = path.join(process.cwd(), 'texttool.html')

if (!fs.existsSync(distHtml)) {
  console.error('dist/texttool.html not found. Run `npm run build:html` first.')
  process.exit(1)
}

fs.copyFileSync(distHtml, rootHtml)
console.log('wrote', rootHtml)


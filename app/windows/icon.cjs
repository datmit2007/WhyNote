// Produce native-size PNG resources instead of letting the shell resize a single frame.
// Only needed when the mark changes. Run with Node and sharp before build.ps1.
const fs = require('node:fs'),
  path = require('node:path')
const sharp = require('sharp')
const sizes = [16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 60, 64, 72, 80, 96, 128, 192, 256]

function notebook(n) {
  const px = (v) => Math.round((v * n) / 64)
  const small = n <= 24
  const l = px(6),
    t = Math.max(1, px(2)),
    w = n - l - px(2),
    h = n - 2 * t
  const spine = px(17),
    radius = px(10)
  const cap = Math.max(1, px(4))
  const ring = (y) =>
    '<rect x="' +
    px(1) +
    '" y="' +
    Math.floor(px(y) - cap / 2) +
    '" width="' +
    px(12) +
    '" height="' +
    cap +
    '" rx="' +
    cap / 2 +
    '" fill="#dadada"/>'
  const frame = 'x="' + l + '" y="' + t + '" width="' + w + '" height="' + h + '" rx="' + radius + '"'
  const d = small
    ? 'M20 19 L27 46 L37 26 L46 46 L54 19'
    : 'M22 18 L29 46 Q29.4 47 30 46 L38 26 L46 46 Q46.6 47 47 46 L55 18'
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    n +
    '" height="' +
    n +
    '">' +
    '<defs><clipPath id="cover"><rect ' +
    frame +
    '/></clipPath></defs>' +
    '<rect ' +
    frame +
    ' fill="#242425"/>' +
    '<g clip-path="url(#cover)"><rect x="0" y="0" width="' +
    spine +
    '" height="' +
    n +
    '" fill="#5c5b5b"/>' +
    '<rect ' +
    frame +
    ' fill="none" stroke="#ffffff" stroke-opacity=".22" stroke-width="' +
    Math.max(1, n / 32) +
    '"/></g>' +
    [17, 32, 47].map(ring).join('') +
    '<path transform="scale(' +
    n / 64 +
    ')" d="' +
    d +
    '" fill="none" stroke="#fcfcfa" stroke-width="' +
    (small ? 6.8 : 5.35) +
    '" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  return sharp(Buffer.from(svg)).png().toBuffer()
}
async function build() {
  const frames = await Promise.all(sizes.map(notebook))
  const headers = Buffer.alloc(6 + 16 * frames.length)
  headers.writeUInt16LE(1, 2)
  headers.writeUInt16LE(sizes.length, 4)
  let offset = headers.length
  frames.forEach((frame, i) => {
    const p = 6 + i * 16
    headers[p] = headers[p + 1] = sizes[i] % 256
    headers.writeUInt16LE(1, p + 4)
    headers.writeUInt16LE(32, p + 6)
    headers.writeUInt32LE(frame.length, p + 8)
    headers.writeUInt32LE(offset, p + 12)
    offset += frame.length
  })
  fs.writeFileSync(path.join(__dirname, 'WhyNote.ico'), Buffer.concat([headers, ...frames]))
}
build().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

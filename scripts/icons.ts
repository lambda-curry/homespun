// Makes every icon from brand/logo.png by resizing it. Run `npm run icons` after changing the logo.

import sharp from 'sharp'

const logo = new URL('../brand/logo.png', import.meta.url).pathname
const dir = new URL('../public/icons/', import.meta.url).pathname
const { width, height } = await sharp(logo).metadata()
if (width !== height || width < 512) throw new Error(`brand/logo.png is ${width} by ${height}. It has to be square, at least 512.`)

const make = (size: number, name: string) => sharp(logo).resize(size, size).png({ compressionLevel: 9 }).toFile(`${dir}${name}`)

/** Android draws the small sign beside a notification from the see-through parts alone: dark becomes solid, light becomes clear. */
async function badge(size: number, name: string) {
  const solid = await sharp(logo).resize(size, size).greyscale().normalise({ lower: 20, upper: 60 }).negate().raw().toBuffer()
  await sharp({ create: { width: size, height: size, channels: 3, background: '#fff' } })
    .joinChannel(solid, { raw: { width: size, height: size, channels: 1 } })
    .png()
    .toFile(`${dir}${name}`)
}

await Promise.all([
  make(32, 'favicon-32.png'),
  make(180, 'apple-touch-icon.png'),
  make(192, 'icon-192.png'),
  // Also the `maskable` one: phones cut it to a shape, so the logo keeps its drawing inside the middle 80%.
  make(512, 'icon-512.png'),
  badge(96, 'badge-96.png'),
])
console.log('icons made')

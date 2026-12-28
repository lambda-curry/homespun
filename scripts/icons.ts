// Makes the home screen icons from public/icons/icon.svg. Run `npm run icons` after changing it.

import { readFileSync } from 'node:fs'
import sharp from 'sharp'

const dir = new URL('../public/icons/', import.meta.url).pathname
const svg = readFileSync(`${dir}icon.svg`, 'utf8')
// Phones cut their own corners, so their icons are square; `maskable` also keeps the drawing inside the safe middle.
const square = svg.replace(/ rx="[^"]*"/, '')
const make = (source: string, size: number, name: string) => sharp(Buffer.from(source), { density: 1200 }).resize(size, size).png().toFile(`${dir}${name}`)

await Promise.all([
  make(svg, 192, 'icon-192.png'),
  make(svg, 512, 'icon-512.png'),
  make(square, 180, 'apple-touch-icon.png'),
  make(square, 512, 'icon-maskable-512.png'),
])
console.log('icons made')

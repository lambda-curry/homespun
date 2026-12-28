import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyHost, toInternalPath, toPublicPath } from '../src/lib/hosts.ts'

const at = (host: string) => classifyHost(host, 'home.example.com')

test('only the app, its previews and this computer are answered', () => {
  for (const host of ['home.example.com', 'HOME.example.com', 'localhost', '127.0.0.1']) assert.deepEqual(at(host), { kind: 'app' })
  assert.deepEqual(at('components.home.example.com'), { kind: 'components' })
  assert.deepEqual(at('garden.home.example.com'), { kind: 'preview', name: 'garden' })
  for (const host of ['evil.com', 'example.com', 'home.example.com.evil.com', 'xhome.example.com', 'a.b.home.example.com', '10.0.0.4', '']) assert.deepEqual(at(host), { kind: 'unknown' }, host)
})

test('gallery and preview routes can only be reached through their own subdomain', () => {
  for (const path of ['/~components', '/~preview/garden', '/%7Ecomponents', '/%7epreview/garden']) assert.equal(toInternalPath(at('home.example.com'), path), '/-/not-found')
  assert.equal(toInternalPath(at('components.home.example.com'), '/'), '/~components')
  assert.equal(toInternalPath(at('garden.home.example.com'), '/'), '/~preview/garden')
  assert.equal(toInternalPath(at('garden.home.example.com'), '/~components'), '/-/not-found')
  assert.equal(toInternalPath(at('garden.home.example.com'), '/media/1'), '/media/1')
  assert.equal(toPublicPath('/~preview/garden'), '/')
  assert.equal(toPublicPath('/settings'), '/settings')
})

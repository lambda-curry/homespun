// web-push 4 has no types of its own, and @types/web-push describes version 3. Only what push.ts uses is here.
declare module 'web-push' {
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string }
  export function getVapidHeaders(audience: string, subject: string, publicKey: string, privateKey: string, encoding: 'aes128gcm'): { Authorization: string }
  export function encrypt(p256dh: string, auth: string, payload: string, encoding: 'aes128gcm'): { cipherText: Buffer }
}

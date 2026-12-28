/** The logo, on its own background so it looks the same in light and dark. Made from brand/logo.png by `npm run icons`. */
export function Mark({ className = '' }: { className?: string }) {
  return <img src="/icons/icon-192.png" alt="" width={192} height={192} className={`rounded-[22%] ${className}`} />
}

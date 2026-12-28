/** Four threads, over and under. The same drawing is in public/icons/icon.svg. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true">
      <path d="M8 2.5v10M8 20.6v.9M16 2.5v.9M16 11.5v10" />
      <path d="M2.5 8h.9M11.5 8h10M2.5 16h10M20.6 16h.9" />
    </svg>
  )
}

import type { SVGProps } from 'react'

type KairoLogoProps = SVGProps<SVGSVGElement> & {
  size?: number
}

/**
 * Minimal geometric Kairo mark: a vertical playhead stem paired with a crisp K cut.
 */
export function KairoLogo({ size = 20, ...props }: KairoLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <rect x="4.5" y="4" width="2.5" height="16" rx="1.25" fill="currentColor" />
      <path
        d="M18.5 5L10.25 12L18.5 19"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

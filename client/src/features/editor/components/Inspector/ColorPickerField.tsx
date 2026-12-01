import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Pipette } from 'lucide-react'

type RGB = { r: number; g: number; b: number }
type HSV = { h: number; s: number; v: number }

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n))
}

function normalizeHex(raw: string): string | null {
  const s = raw.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return '#' + s.split('').map(c => c + c).join('').toLowerCase()
  }
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return '#' + s.toLowerCase()
  }
  return null
}

function hexToRgb(hex: string): RGB {
  const clean = normalizeHex(hex) ?? '#ffffff'
  const n = parseInt(clean.slice(1), 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

function rgbToHex({ r, g, b }: RGB): string {
  const toHex = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h = Math.round(h * 60)
    if (h < 0) h += 360
  }
  const s = max === 0 ? 0 : d / max
  return { h, s, v: max }
}

function hsvToRgb({ h, s, v }: HSV): RGB {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let rn = 0
  let gn = 0
  let bn = 0
  if (h < 60) [rn, gn, bn] = [c, x, 0]
  else if (h < 120) [rn, gn, bn] = [x, c, 0]
  else if (h < 180) [rn, gn, bn] = [0, c, x]
  else if (h < 240) [rn, gn, bn] = [0, x, c]
  else if (h < 300) [rn, gn, bn] = [x, 0, c]
  else [rn, gn, bn] = [c, 0, x]
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  }
}

export function ColorPickerField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (hex: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(hexToRgb(value)))
  const [hexDraft, setHexDraft] = useState(() => normalizeHex(value) ?? '#ffffff')
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 })

  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const spectrumRef = useRef<HTMLDivElement>(null)
  const hueRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const normalized = normalizeHex(value)
    if (normalized) {
      setHexDraft(normalized)
      setHsv(prev => {
        const next = rgbToHsv(hexToRgb(normalized))
        // Preserve hue when saturation/value is at grayscale edge
        return next.s === 0 ? { ...next, h: prev.h } : next
      })
    }
  }, [value])

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    const pop = popoverRef.current
    if (!trigger || !pop) return

    const tRect = trigger.getBoundingClientRect()
    const pRect = pop.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const pad = 8
    const gap = 6

    // Prefer aligning left edge with trigger, or flip left if it overflows the right edge
    let left = tRect.left
    if (left + pRect.width > vw - pad) {
      left = tRect.right - pRect.width
    }
    if (left + pRect.width > vw - pad) {
      left = vw - pRect.width - pad
    }
    left = Math.max(pad, left)

    // Prefer opening below trigger, or flip above if insufficient space below
    let top = tRect.bottom + gap
    if (top + pRect.height > vh - pad) {
      const aboveTop = tRect.top - gap - pRect.height
      if (aboveTop >= pad) {
        top = aboveTop
      } else {
        top = Math.max(pad, vh - pRect.height - pad)
      }
    }

    setCoords({ top: Math.round(top), left: Math.round(left) })
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()

    const onWinChange = () => updatePosition()
    window.addEventListener('resize', onWinChange)
    window.addEventListener('scroll', onWinChange, true)

    const ro = new ResizeObserver(onWinChange)
    if (triggerRef.current) ro.observe(triggerRef.current)
    if (popoverRef.current) ro.observe(popoverRef.current)

    return () => {
      window.removeEventListener('resize', onWinChange)
      window.removeEventListener('scroll', onWinChange, true)
      ro.disconnect()
    }
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const commitHsv = (next: HSV) => {
    setHsv(next)
    const hex = rgbToHex(hsvToRgb(next))
    setHexDraft(hex)
    onChange(hex)
  }

  const handleSpectrumDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = spectrumRef.current
    if (!el) return
    const apply = (clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect()
      const s = clamp((clientX - rect.left) / rect.width, 0, 1)
      const v = clamp(1 - (clientY - rect.top) / rect.height, 0, 1)
      commitHsv({ ...hsv, s, v })
    }
    apply(e.clientX, e.clientY)
    const onMove = (ev: PointerEvent) => apply(ev.clientX, ev.clientY)
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleHueDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = hueRef.current
    if (!el) return
    const apply = (clientX: number) => {
      const rect = el.getBoundingClientRect()
      const h = Math.round(clamp((clientX - rect.left) / rect.width, 0, 1) * 360) % 360
      commitHsv({ ...hsv, h })
    }
    apply(e.clientX)
    const onMove = (ev: PointerEvent) => apply(ev.clientX)
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const currentRgb = hsvToRgb(hsv)
  const currentHex = rgbToHex(currentRgb)
  const hasEyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window

  const pickEyedropper = async () => {
    try {
      const EyeDropperCtor = (window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper
      const result = await new EyeDropperCtor().open()
      const norm = normalizeHex(result.sRGBHex)
      if (norm) {
        setHexDraft(norm)
        setHsv(rgbToHsv(hexToRgb(norm)))
        onChange(norm)
      }
    } catch {
      /* User cancelled eyedropper. */
    }
  }

  return (
    <div className="number-field">
      <span>{label}</span>
      <button
        ref={triggerRef}
        type="button"
        className="color-swatch-trigger"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <span className="color-swatch-chip" style={{ backgroundColor: currentHex }} />
        <span className="technical">{currentHex.toUpperCase()}</span>
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="color-popover"
            role="dialog"
            aria-label={`${label} picker`}
            style={{ top: coords.top, left: coords.left }}
          >
            <div
              ref={spectrumRef}
              className="color-spectrum"
              style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }}
              onPointerDown={handleSpectrumDrag}
            >
              <div className="color-spectrum-white" />
              <div className="color-spectrum-black" />
              <div
                className="color-spectrum-thumb"
                style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
              />
            </div>

            <div className="color-controls-row">
              {hasEyeDropper && (
                <button
                  type="button"
                  className="color-eyedropper"
                  title="Pick color from screen"
                  aria-label="Pick color from screen"
                  onClick={() => void pickEyedropper()}
                >
                  <Pipette size={14} />
                </button>
              )}
              <div ref={hueRef} className="color-hue-slider" onPointerDown={handleHueDrag}>
                <div className="color-hue-thumb" style={{ left: `${(hsv.h / 360) * 100}%` }} />
              </div>
            </div>

            <div className="color-inputs-grid">
              <label className="color-input-cell color-hex-cell">
                <span>HEX</span>
                <input
                  type="text"
                  value={hexDraft}
                  onChange={e => {
                    const next = e.target.value
                    setHexDraft(next)
                    const norm = normalizeHex(next)
                    if (norm) {
                      setHsv(rgbToHsv(hexToRgb(norm)))
                      onChange(norm)
                    }
                  }}
                  onBlur={() => setHexDraft(currentHex)}
                />
              </label>
              {(['r', 'g', 'b'] as const).map(ch => (
                <label key={ch} className="color-input-cell">
                  <span>{ch.toUpperCase()}</span>
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={currentRgb[ch]}
                    onChange={e => {
                      const val = clamp(Number(e.target.value) || 0, 0, 255)
                      const nextRgb = { ...currentRgb, [ch]: val }
                      const nextHex = rgbToHex(nextRgb)
                      setHexDraft(nextHex)
                      setHsv(rgbToHsv(nextRgb))
                      onChange(nextHex)
                    }}
                  />
                </label>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}

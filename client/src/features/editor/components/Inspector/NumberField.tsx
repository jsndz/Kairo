import { useId } from 'react'
import { RotateCcw } from 'lucide-react'

export function NumberField({
  label,
  value,
  change,
  max,
  min = 0,
  step = 1,
  unit = 's',
  slider = false,
  onReset,
}: {
  label: string
  value: number
  change: (value: number) => void
  max: number
  min?: number
  step?: number
  unit?: string
  slider?: boolean
  onReset?: () => void
}) {
  const inputId = useId()
  return (
    <div className="number-field-wrap">
      <label className="number-field" htmlFor={inputId}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {label}
          {onReset && (
            <button
              type="button"
              className="number-reset-btn"
              title={`Reset ${label}`}
              aria-label={`Reset ${label}`}
              onClick={onReset}
            >
              <RotateCcw size={10} />
            </button>
          )}
        </span>
        <span className="number-input">
          <input
            id={inputId}
            key={value}
            type="number"
            min={min}
            max={max}
            step="any"
            defaultValue={+value.toFixed(3)}
            onBlur={event => {
              const next = event.currentTarget.valueAsNumber
              if (Number.isFinite(next)) change(Math.max(min, Math.min(max, next)))
              event.currentTarget.value = String(+value.toFixed(3))
            }}
            onKeyDown={event => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
          <small>{unit}</small>
        </span>
      </label>
      {slider && (
        <input
          type="range"
          className="number-field-slider"
          aria-label={`${label} slider`}
          min={min}
          max={max}
          step={step}
          value={Math.max(min, Math.min(max, value))}
          onChange={e => change(e.currentTarget.valueAsNumber)}
        />
      )}
    </div>
  )
}

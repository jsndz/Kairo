import { FPS, type Clip, type Transition } from '../../state/model.ts'
import { NumberField } from './NumberField.tsx'
import { buildClipStyle, type DispatchFn } from './inspectorUtils.ts'

function TransitionControl({
  edge,
  clip,
  dispatch,
}: {
  edge: 'in' | 'out'
  clip: Clip
  dispatch: DispatchFn
}) {
  const isIn = edge === 'in'
  const current = isIn ? clip.transitionIn : clip.transitionOut
  const fieldKey = isIn ? 'transitionIn' : 'transitionOut'

  return (
    <>
      <label className="number-field">
        <span>{isIn ? 'In' : 'Out'}</span>
        <select
          aria-label={isIn ? 'Transition in' : 'Transition out'}
          className="number-input"
          value={current?.type ?? 'none'}
          onChange={e => {
            const t = e.target.value
            void dispatch(
              buildClipStyle(clip, {
                [fieldKey]:
                  t === 'none'
                    ? undefined
                    : { type: t as Transition['type'], durationFrames: current?.durationFrames ?? 15 },
              }),
            )
          }}
        >
          <option value="none">None</option>
          <option value="crossfade">Crossfade</option>
          <option value="fade-black">Fade Black</option>
          <option value="wipe-left">Wipe Left</option>
          <option value="wipe-right">Wipe Right</option>
          {isIn && <option value="slide-left">Slide Left</option>}
        </select>
      </label>
      {current && (
        <NumberField
          label={isIn ? 'In duration' : 'Out duration'}
          value={current.durationFrames / FPS}
          min={0.1}
          max={clip.length / FPS}
          step={0.1}
          unit="s"
          change={value =>
            void dispatch(
              buildClipStyle(clip, {
                [fieldKey]: {
                  ...current,
                  durationFrames: Math.max(1, Math.round(value * FPS)),
                },
              }),
            )
          }
        />
      )}
    </>
  )
}

export function InspectorVisualSections({ clip, dispatch }: { clip: Clip; dispatch: DispatchFn }) {
  return (
    <>
      <div className="inspector-group" key={clip.id + '-crop'}>
        <h3>Crop & Color</h3>
        <label className="number-field">
          <span>Fit mode</span>
          <select
            aria-label="Fit mode"
            className="number-input"
            value={clip.fitMode ?? 'contain'}
            onChange={e =>
              void dispatch(
                buildClipStyle(clip, { fitMode: e.target.value as 'contain' | 'cover' | 'fill' }),
              )
            }
          >
            <option value="contain">Contain</option>
            <option value="cover">Cover</option>
            <option value="fill">Fill</option>
          </select>
        </label>
        <NumberField
          label="Crop top"
          value={Math.round((clip.crop?.top ?? 0) * 100)}
          min={0}
          max={45}
          unit="%"
          change={value =>
            void dispatch(buildClipStyle(clip, { crop: { ...clip.crop, top: value / 100 } }))
          }
        />
        <NumberField
          label="Crop bottom"
          value={Math.round((clip.crop?.bottom ?? 0) * 100)}
          min={0}
          max={45}
          unit="%"
          change={value =>
            void dispatch(buildClipStyle(clip, { crop: { ...clip.crop, bottom: value / 100 } }))
          }
        />
        <label className="number-field">
          <span>Color preset</span>
          <select
            aria-label="Color preset"
            className="number-input"
            value={clip.color?.preset ?? 'none'}
            onChange={e =>
              void dispatch(
                buildClipStyle(clip, {
                  color: {
                    ...clip.color,
                    preset: e.target.value as 'none' | 'bw' | 'warm' | 'cool' | 'vintage',
                  },
                }),
              )
            }
          >
            <option value="none">None</option>
            <option value="bw">B&W</option>
            <option value="warm">Warm</option>
            <option value="cool">Cool</option>
            <option value="vintage">Vintage</option>
          </select>
        </label>
        <NumberField
          label="Brightness"
          value={Math.round((clip.color?.brightness ?? 0) * 100)}
          min={-100}
          max={100}
          step={5}
          unit="%"
          slider
          onReset={() => void dispatch(buildClipStyle(clip, { color: { ...clip.color, brightness: 0 } }))}
          change={value =>
            void dispatch(buildClipStyle(clip, { color: { ...clip.color, brightness: value / 100 } }))
          }
        />
        <NumberField
          label="Contrast"
          value={Math.round((clip.color?.contrast ?? 1) * 100)}
          min={0}
          max={200}
          step={5}
          unit="%"
          slider
          onReset={() => void dispatch(buildClipStyle(clip, { color: { ...clip.color, contrast: 1 } }))}
          change={value =>
            void dispatch(buildClipStyle(clip, { color: { ...clip.color, contrast: value / 100 } }))
          }
        />
      </div>

      <div className="inspector-group" key={clip.id + '-trans'}>
        <h3>Transitions</h3>
        <TransitionControl edge="in" clip={clip} dispatch={dispatch} />
        <TransitionControl edge="out" clip={clip} dispatch={dispatch} />
      </div>
    </>
  )
}

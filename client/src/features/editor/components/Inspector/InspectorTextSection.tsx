import type { Clip } from '../../state/model.ts'
import { ColorPickerField } from './ColorPickerField.tsx'
import { NumberField } from './NumberField.tsx'
import { buildClipStyle, type DispatchFn } from './inspectorUtils.ts'

export function InspectorTextSection({ clip, dispatch }: { clip: Clip; dispatch: DispatchFn }) {
  return (
    <div className="inspector-group" key={clip.id + '-text'}>
      <h3>{clip.kind === 'subtitle' ? 'Caption' : 'Title Text'}</h3>
      <label className="number-field">
        <span>Text</span>
        <input
          type="text"
          className="number-input"
          value={clip.text?.text ?? ''}
          onChange={e =>
            void dispatch(
              buildClipStyle(clip, {
                text: { ...clip.text, text: e.target.value },
              }),
            )
          }
        />
      </label>
      <NumberField
        label="Font size"
        value={clip.text?.fontSize ?? (clip.kind === 'subtitle' ? 28 : 48)}
        min={12}
        max={160}
        step={2}
        unit="px"
        change={value =>
          void dispatch(
            buildClipStyle(clip, {
              text: { text: clip.text?.text ?? '', ...clip.text, fontSize: Math.round(value) },
            }),
          )
        }
      />
      <ColorPickerField
        label="Color"
        value={clip.text?.color ?? '#ffffff'}
        onChange={color =>
          void dispatch(
            buildClipStyle(clip, {
              text: { text: clip.text?.text ?? '', ...clip.text, color },
            }),
          )
        }
      />
      <label className="number-field">
        <span>Align</span>
        <select
          aria-label="Text align"
          className="number-input"
          value={clip.text?.align ?? 'center'}
          onChange={e =>
            void dispatch(
              buildClipStyle(clip, {
                text: {
                  text: clip.text?.text ?? '',
                  ...clip.text,
                  align: e.target.value as 'left' | 'center' | 'right',
                },
              }),
            )
          }
        >
          <option value="left">Left</option>
          <option value="center">Center</option>
          <option value="right">Right</option>
        </select>
      </label>
      <label className="number-field">
        <span>Bold</span>
        <input
          type="checkbox"
          checked={Boolean(clip.text?.bold)}
          onChange={e =>
            void dispatch(
              buildClipStyle(clip, {
                text: { text: clip.text?.text ?? '', ...clip.text, bold: e.target.checked },
              }),
            )
          }
        />
      </label>
    </div>
  )
}

import { AudioLines, Film, Image, Plus } from 'lucide-react'
import { timecode, type Asset, type Media } from '../../state/model.ts'
import { retryMedia } from '../../media/mediaManager.ts'
import { KAIRO_DND_MIME } from '../Sidebar/LibraryPanels.tsx'

export function MediaItem({
  asset,
  record,
  upload,
  onAdd,
}: {
  asset: Media
  record?: Asset
  upload?: { active?: boolean; progress?: number; error?: unknown }
  onAdd: (media: Media) => void
}) {
  const failed = Boolean(upload?.error || record?.status === 'failed')

  return (
    <button
      type="button"
      draggable={!failed}
      className={'media-row ' + (failed ? 'upload-error' : '')}
      onDragStart={e => {
        e.dataTransfer.setData(KAIRO_DND_MIME, JSON.stringify({ kind: 'media', mediaId: asset.id }))
      }}
      onClick={() => onAdd(asset)}
      title={'Click or drag ' + asset.name + ' onto any timeline track'}
    >
      <span className={'media-thumb ' + asset.kind}>
        {asset.poster ? (
          <img src={asset.poster} alt="" />
        ) : asset.kind === 'audio' ? (
          <AudioLines size={19} />
        ) : asset.kind === 'image' ? (
          <Image size={19} />
        ) : (
          <Film size={19} />
        )}
      </span>
      <span className="media-details">
        <strong>{asset.name}</strong>
        <small>
          {timecode(asset.frames, false)} ·{' '}
          {upload?.active
            ? `Uploading… ${upload.progress ?? 0}%`
            : failed
              ? 'Upload failed'
              : asset.kind}
        </small>
      </span>
      {failed ? (
        <span
          role="button"
          tabIndex={0}
          className="retry-upload"
          onClick={e => {
            e.stopPropagation()
            retryMedia(asset.id)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.stopPropagation()
              retryMedia(asset.id)
            }
          }}
        >
          Retry
        </span>
      ) : (
        <Plus size={15} className="asset-add" />
      )}
    </button>
  )
}

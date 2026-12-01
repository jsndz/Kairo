import { AudioLines, Film, Image, Plus, Trash2 } from 'lucide-react'
import { timecode, type Asset, type Media } from '../../state/model.ts'
import { removeLocalMedia, retryMedia } from '../../media/mediaManager.ts'
import { useEditor } from '../../state/store.ts'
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
  const deleteAsset = useEditor(state => state.deleteAsset)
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
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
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
        <span
          role="button"
          tabIndex={0}
          className="asset-delete"
          title={`Delete ${asset.name}`}
          aria-label={`Delete ${asset.name}`}
          onClick={e => {
            e.stopPropagation()
            removeLocalMedia(asset.id)
            void deleteAsset(asset.id)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              removeLocalMedia(asset.id)
              void deleteAsset(asset.id)
            }
          }}
        >
          <Trash2 size={14} />
        </span>
      </div>
    </button>
  )
}

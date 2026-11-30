import { memo } from 'react'
import { AudioLines, Captions, Film, Image, Type } from 'lucide-react'
import { FPS, type Asset, type Clip, type Media } from '../../state/model.ts'
import { Waveform } from '../Waveform.tsx'

export const ClipContent = memo(function ClipContent({
  asset,
  source,
  clip,
}: {
  asset?: Asset
  source?: Media
  clip: Clip
}) {
  if (clip.kind === 'text' || clip.kind === 'subtitle') {
    return (
      <span className="clip-name">
        {clip.kind === 'subtitle' ? <Captions size={12} /> : <Type size={12} />}
        {clip.text?.text || (clip.kind === 'subtitle' ? 'Caption' : 'Title')}
      </span>
    )
  }
  if (!asset) return null

  const showWaveform =
    source &&
    asset.frames <= FPS * 600 &&
    (asset.kind === 'audio' || (asset.kind === 'video' && clip.volume > 0))

  return (
    <>
      <span className="clip-name">
        {asset.kind === 'video' ? (
          <Film size={12} />
        ) : asset.kind === 'audio' ? (
          <AudioLines size={12} />
        ) : (
          <Image size={12} />
        )}
        {asset.name}
        {!source && ' · Missing media'}
      </span>
      {showWaveform && (
        <Waveform
          src={source.src}
          offset={clip.offset}
          length={clip.length}
          frames={asset.frames}
          volume={clip.volume}
        />
      )}
    </>
  )
})

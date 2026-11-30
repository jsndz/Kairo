import { Keyboard } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { WorkspaceDialog } from '@/components/ui/workspace-dialog'

const shortcuts = [
  { action: 'Play or pause', keys: 'Space' },
  { action: 'Split selected clip at playhead', keys: 'S' },
  { action: 'Delete selected clip', keys: 'Delete / Backspace' },
  { action: 'Undo', keys: 'Ctrl or ⌘ + Z' },
  { action: 'Redo', keys: 'Ctrl or ⌘ + Shift + Z' },
  { action: 'Show keyboard shortcuts', keys: '?' },
]

export function KeyboardShortcutHelp({ open, onOpenChange }: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>
        <Button variant="outline" size="icon" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
          <Keyboard aria-hidden="true" />
        </Button>
      </Dialog.Trigger>
      <WorkspaceDialog
        title="Keyboard shortcuts"
        description="Editor shortcuts are available when focus is outside a text input."
        icon={<Keyboard size={18} />}
      >
        <dl className="divide-y divide-hairline">
          {shortcuts.map(({ action, keys }) => (
            <div key={action} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2.5 first:pt-0 last:pb-0">
              <dt className="text-sm text-body">{action}</dt>
              <dd><kbd className="inline-block rounded-sm border border-canvas-mid bg-canvas px-1.5 py-1 font-mono text-xs text-foreground">{keys}</kbd></dd>
            </div>
          ))}
        </dl>
      </WorkspaceDialog>
    </Dialog.Root>
  )
}

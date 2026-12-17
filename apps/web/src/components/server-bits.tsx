import type { Server, ServerStatus } from '@hako/shared'
import { Badge, StatusDot } from '@hako/ui'
import { useTranslation } from 'react-i18next'

const TONES: Record<ServerStatus, 'success' | 'warning' | 'neutral'> = {
  running: 'success',
  starting: 'warning',
  stopping: 'warning',
  offline: 'neutral',
}

export function StatusBadge({ status, sleeping }: { status: ServerStatus; sleeping?: boolean }) {
  const { t } = useTranslation()
  const tone = sleeping && status === 'offline' ? 'info' : TONES[status]
  return (
    <Badge variant={tone} size="md">
      <StatusDot tone={tone} pulse={status === 'starting' || status === 'stopping'} />
      {tone === 'info' ? t('status.sleeping') : t(`status.${status}`)}
    </Badge>
  )
}

export function serverAddress(server: Server) {
  if (server.address) return server.address
  const port = server.ports[0]
  return port ? `${location.hostname}:${port.host}` : location.hostname
}

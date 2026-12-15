import { useQuery } from '@tanstack/react-query'
import { Alert } from '@hako/ui'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'

export function DockerWarning() {
  const { t } = useTranslation()
  const system = useQuery({ queryKey: ['system'], queryFn: api.system, staleTime: 30_000 })
  if (system.data?.docker !== false) return null
  return (
    <Alert variant="warning" title={t('system.dockerTitle')} className="mb-6">
      {t('system.dockerHint')}
    </Alert>
  )
}

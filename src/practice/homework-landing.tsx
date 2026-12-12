import { useState } from 'react'
import { UploadCloud } from 'lucide-react'
import { importHomeworkPackFile } from './homework-io'
import { navigate } from '../use-route'
import { useT } from '../i18n/index'
import './practice.css'

/**
 * A diák belépőlapja házi feladat csomaghoz (`/hazi`): egy fájlválasztó /
 * dobózóna, ami a kapott `.json` csomagot megnyitja a gyakorlóban.
 */
export function HomeworkLandingPage() {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const openFile = async (file: File) => {
    setBusy(true)
    setError(null)
    try {
      const imported = await importHomeworkPackFile(file)
      navigate(`/gyakorlas?bank=${encodeURIComponent(imported.bankId)}&hazi=1`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('hw.openFailed'))
      setBusy(false)
    }
  }

  return (
    <main className="practice">
      <header className="practice-bar">
        <span className="practice-name">{t('hw.landingTitle')}</span>
      </header>
      <section className="practice-card">
        <p className="practice-hint">{t('hw.landingHint')}</p>
        {error && <p className="home-error" role="alert">{error}</p>}
        <label className="bank-import-drop convert-drop">
          <input
            type="file"
            accept="application/json,.json"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void openFile(file)
            }}
          />
          <UploadCloud aria-hidden="true" />
          <strong>{busy ? t('imports.reading') : t('hw.dropHere')}</strong>
          <span>{t('conv.orClick')}</span>
        </label>
      </section>
    </main>
  )
}

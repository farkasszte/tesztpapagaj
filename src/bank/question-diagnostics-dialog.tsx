import { useEffect, useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, BarChart3, X } from 'lucide-react'
import type { Question as BankQuestion } from '../exam/exam'
import { buildBankDiagnostics, weakQuestionIds } from '../game/diagnostics'
import { loadQuestionStats } from '../game/question-stats'
import type { GameResult } from '../game/results'
import { listResults } from '../game/results-store'
import { useT } from '../i18n/index'
import { useModalScrollLock } from '../use-modal-scroll-lock'

type SortMode = 'weakest' | 'bank'

export function QuestionBankDiagnosticsDialog({
  bankId,
  bankName,
  questions,
  onPracticeWeak,
  onClose,
}: {
  bankId: string
  bankName: string
  questions: readonly BankQuestion[]
  onPracticeWeak: () => void
  onClose: () => void
}) {
  const t = useT()
  const titleId = useId()
  const [sort, setSort] = useState<SortMode>('weakest')
  const [results, setResults] = useState<GameResult[]>([])
  const [stats] = useState(() => loadQuestionStats())

  useModalScrollLock()

  useEffect(() => {
    let live = true
    void listResults().then((loaded) => {
      if (live) setResults(loaded.filter((entry) => !entry.bankId || entry.bankId === bankId))
    })
    return () => {
      live = false
    }
  }, [bankId])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const summary = useMemo(
    () => buildBankDiagnostics(questions, stats, results),
    [questions, stats, results],
  )
  const weakIds = useMemo(() => weakQuestionIds(questions, stats), [questions, stats])

  const sortedRows = useMemo(() => {
    if (sort === 'bank') return summary.rows
    return [...summary.rows].sort((a, b) => {
      if (a.percent === null && b.percent === null) return a.number - b.number
      if (a.percent === null) return 1
      if (b.percent === null) return -1
      return a.percent - b.percent || b.asked - a.asked
    })
  }, [summary.rows, sort])

  return createPortal(
    <div
      className="dialog-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="diagnostics-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="dialog-header diagnostics-header">
          <div>
            <h2 id={titleId}>
              <BarChart3 aria-hidden="true" /> {t('diag.title', { name: bankName })}
            </h2>
            <p className="diagnostics-subtitle">{t('diag.subtitle')}</p>
          </div>
          <button type="button" className="question-bank-action" aria-label={t('common.close')} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="diagnostics-summary">
          <div className="diagnostics-metric">
            <strong>{summary.measuredCount}/{questions.length}</strong>
            <span>{t('diag.measured')}</span>
          </div>
          <div className="diagnostics-metric">
            <strong>{summary.averagePercent === null ? '–' : `${summary.averagePercent}%`}</strong>
            <span>{t('diag.average')}</span>
          </div>
          <div className="diagnostics-metric" data-warn={summary.weakCount > 0 ? 'yes' : undefined}>
            <strong>{summary.weakCount}</strong>
            <span>{t('diag.weakCount')}</span>
          </div>
        </div>

        <div className="diagnostics-toolbar">
          <div className="diagnostics-sort" role="group" aria-label={t('diag.sortLabel')}>
            <button
              type="button"
              className="secondary-button"
              aria-pressed={sort === 'weakest'}
              onClick={() => setSort('weakest')}
            >
              {t('diag.sortWeakest')}
            </button>
            <button
              type="button"
              className="secondary-button"
              aria-pressed={sort === 'bank'}
              onClick={() => setSort('bank')}
            >
              {t('diag.sortBank')}
            </button>
          </div>
          {weakIds.length > 0 && (
            <button type="button" className="primary-button" onClick={onPracticeWeak}>
              {t('diag.practiceWeak', { count: weakIds.length })}
            </button>
          )}
        </div>

        {summary.measuredCount === 0 ? (
          <p className="diagnostics-empty">{t('diag.empty')}</p>
        ) : (
          <ol className="diagnostics-list">
            {sortedRows.map((row) => (
              <li key={row.id} className="diagnostics-row" data-weak={row.weak ? 'yes' : undefined}>
                <div className="diagnostics-row-head">
                  <span className="diagnostics-num">#{row.number}</span>
                  <span className="diagnostics-preview">{row.preview}</span>
                  <span className="diagnostics-rate">
                    {row.weak && <AlertTriangle aria-hidden="true" className="diagnostics-warn-icon" />}
                    {row.percent === null
                      ? t('diag.noData')
                      : `${row.percent}% (${row.right}/${row.asked})`}
                  </span>
                </div>
                {row.distractors.length > 0 && (
                  <ul className="diagnostics-distractors" aria-label={t('diag.distractors')}>
                    {row.distractors.map((choice) => (
                      <li
                        key={choice.label}
                        className="diagnostics-choice"
                        data-correct={choice.correct ? 'yes' : undefined}
                      >
                        <span className="diagnostics-choice-label">
                          {choice.label}{choice.correct ? ' ✓' : ''}
                        </span>
                        <span className="diagnostics-choice-text">{choice.text}</span>
                        <span className="diagnostics-choice-bar" aria-hidden="true">
                          <span style={{ width: `${choice.percent}%` }} />
                        </span>
                        <span className="diagnostics-choice-pct">{choice.percent}%</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>,
    document.body,
  )
}

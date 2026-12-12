import { useEffect, useMemo, useState } from 'react'
import { DocView } from '../editor/doc-view'
import { acceptedAnswersOf, textIsRight } from '../game/text-match'
import { weakQuestionIds } from '../game/diagnostics'
import { loadQuestionStats } from '../game/question-stats'
import { createQuestionBankWorkspaceService, type QuestionBankResource } from '../bank/question-bank-workspaces'
import { t } from '../i18n/index'
import { navigate } from '../use-route'
import { QrCode } from '../game/qr'
import {
  assignedHomeworkFor,
  encodeHomeworkReceipt,
  homeworkReceiptFileName,
} from './homework'
import { downloadHomeworkReceiptFile } from './homework-io'
import {
  buildPracticeDeck,
  formatExpectedAnswer,
  judgePracticeAnswer,
  practiceQuestionKind,
} from './practice-model'
import { practiceResultText, practiceResultsFor, practiceShareText, savePracticeResult } from './practice-results'
import './practice.css'

/**
 * Gyakorló mód: a Klasszikus egyszemélyes, saját eszközön játszott változata.
 *
 * Nincs szoba, nincs pont, nincs tanár: a diák a saját tempójában halad, minden
 * válasz után azonnal látja, eltalálta-e, a végén pedig a helyes válaszok
 * arányát (pl. 10/20 — 50%). Az eredmény a gépen marad, nem megy sehova.
 *
 * Támogatja a Klasszikus összes kvíztípusát: egyszeres és többes
 * feleletválasztós, igaz/hamis, sorrendezés, párosítás, kiegészítés és rövid
 * válasz. A többrészes (multipart) kérdések kimaradnak — a végén megmondjuk,
 * hány ilyen volt.
 */
export function PracticePage({
  bankId,
  weakOnly = false,
  homeworkMode = false,
}: {
  bankId: string
  weakOnly?: boolean
  homeworkMode?: boolean
}) {
  const [bank, setBank] = useState<QuestionBankResource | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let live = true
    void createQuestionBankWorkspaceService()
      .read(bankId)
      .then((found) => {
        if (!live) return
        if (!found) setMissing(true)
        else setBank(found)
      })
      .catch(() => live && setMissing(true))
    return () => {
      live = false
    }
  }, [bankId])

  const deck = useMemo(() => {
    if (!bank) return null
    const built = buildPracticeDeck(bank.questions, { shuffleAnswers: true })
    if (!weakOnly) return built
    const weak = new Set(weakQuestionIds(bank.questions, loadQuestionStats()))
    const filtered = weak.size > 0 ? built.items.filter((item) => weak.has(item.id)) : built.items
    return { ...built, items: filtered }
  }, [bank, weakOnly])

  const [index, setIndex] = useState(0)
  /** Az eddigi válaszok: `true`, ha eltalálta. */
  const [results, setResults] = useState<boolean[]>([])
  /** Az épp megválaszolt kérdés eredménye (felfedés előtt `null`). */
  const [verdict, setVerdict] = useState<boolean | null>(null)
  const [typed, setTyped] = useState<string[]>([])
  const [picked, setPicked] = useState<number[]>([])
  const [links, setLinks] = useState<(number | null)[]>([])
  const [activePrompt, setActivePrompt] = useState<number | null>(null)
  const [done, setDone] = useState(false)
  const homeworkMeta = useMemo(() => assignedHomeworkFor(bankId), [bankId])
  const isHomework = homeworkMode || homeworkMeta !== null
  const [studentName, setStudentName] = useState('')
  const [homeworkStarted, setHomeworkStarted] = useState(false)
  const [outcomes, setOutcomes] = useState<{ id: string; outcome: 'R' | 'W' }[]>([])
  const [receiptCopied, setReceiptCopied] = useState(false)
  const [completedAt, setCompletedAt] = useState<number | null>(null)
  /** A telefonon megőrzött eredmények ehhez a bankhoz (legújabb elöl). */
  const [previous, setPrevious] = useState(() => practiceResultsFor(bankId))
  /** Az elrontott kérdések azonosítói ebben a futásban. */
  const [wrongIds, setWrongIds] = useState<string[]>([])
  /** `null`: a teljes pakli; tömb: csak ezek a kérdések („csak a hibásakat"). */
  const [subset, setSubset] = useState<string[] | null>(null)
  /** A megosztás visszajelzése („Kimásolva"), pár másodpercig. */
  const [shared, setShared] = useState(false)

  const receipt = useMemo(() => {
    if (!bank || !done || !isHomework || !homeworkMeta || outcomes.length === 0) return null
    return encodeHomeworkReceipt({
      challengeId: homeworkMeta.challengeId,
      checkSalt: homeworkMeta.checkSalt,
      studentName,
      completedAt: completedAt ?? Date.now(),
      questionIds: outcomes.map((entry) => entry.id),
      outcomes: outcomes.map((entry) => entry.outcome),
      title: homeworkMeta.title || bank.name,
    })
  }, [bank, done, isHomework, homeworkMeta, outcomes, studentName, completedAt])

  if (missing) {
    return (
      <main className="practice">
        <h1>{t('practice.missingTitle')}</h1>
        <p>{t('practice.missingHint')}</p>
        <button type="button" className="secondary-button" onClick={() => navigate('/question-banks')}>
          {t('practice.back')}
        </button>
      </main>
    )
  }

  if (!bank || !deck) {
    return (
      <main className="practice">
        <p className="practice-loading">{t('practice.loading')}</p>
      </main>
    )
  }

  const items = subset
    ? deck.items.filter((question) => subset.includes(question.id))
    : deck.items
  const total = items.length
  const right = results.filter(Boolean).length
  const percent = results.length === 0 ? 0 : Math.round((right / results.length) * 100)
  /** Amit a megosztás elküld — a gomb címkéjében is ott van, hogy látszódjon. */
  const shareText = practiceShareText({ name: bank.name, right, total: results.length })

  if (total === 0) {
    return (
      <main className="practice">
        <h1>{bank.name}</h1>
        <p className="practice-hint">{t('practice.nothingToAsk')}</p>
        <div className="practice-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => navigate(`/jatek?bank=${encodeURIComponent(bank.id)}&mod=kartya`)}
          >
            {t('practice.flashcards')}
          </button>
        </div>
      </main>
    )
  }

  if (isHomework && !homeworkStarted) {
    return (
      <main className="practice">
        <header className="practice-bar">
          <span className="practice-name">{homeworkMeta?.title ?? bank.name}</span>
          {homeworkMeta?.dueAt ? (
            <span className="practice-count">{t('hw.dueLabel', { date: homeworkMeta.dueAt })}</span>
          ) : null}
        </header>
        <section className="practice-card">
          <h1 className="practice-stem">{t('hw.startTitle')}</h1>
          <form
            className="practice-hw-start"
            onSubmit={(event) => {
              event.preventDefault()
              if (studentName.trim()) setHomeworkStarted(true)
            }}
          >
            <label className="practice-hw-field">
              <span>{t('hw.nameLabel')}</span>
              <input
                type="text"
                required
                maxLength={48}
                value={studentName}
                onChange={(event) => setStudentName(event.target.value)}
                placeholder={t('hw.namePlaceholder')}
              />
            </label>
            <button type="submit" className="primary-button" disabled={!studentName.trim()}>
              {t('hw.startButton')}
            </button>
          </form>
        </section>
      </main>
    )
  }

  if (done) {
    return (
      <main className="practice">
        <h1>{homeworkMeta?.title ?? bank.name}</h1>
        <p className="practice-score" data-percent={percent}>
          <span className="practice-score-fraction">
            {right}/{results.length}
          </span>
          <strong className="practice-score-percent">{percent}%</strong>
        </p>
        {receipt ? (
          <section className="practice-receipt">
            <h2>{t('hw.receiptTitle')}</h2>
            <p className="practice-hint">{t('hw.receiptHint')}</p>
            <div className="practice-receipt-qr">
              <QrCode text={receipt.code} size={200} />
            </div>
            <textarea
              readOnly
              rows={3}
              className="practice-receipt-code"
              aria-label={t('hw.receiptTitle')}
              value={receipt.code}
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="practice-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  void navigator.clipboard?.writeText(receipt.code).then(() => {
                    setReceiptCopied(true)
                    setTimeout(() => setReceiptCopied(false), 3000)
                  })
                }}
              >
                {receiptCopied ? t('practice.shared') : t('hw.copyCode')}
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() =>
                  downloadHomeworkReceiptFile(
                    homeworkReceiptFileName(homeworkMeta?.title ?? bank.name, studentName),
                    receipt.json,
                  )
                }
              >
                {t('hw.downloadReceipt')}
              </button>
            </div>
          </section>
        ) : null}
        {wrongIds.length > 0 ? (
          <div className="practice-review">
            <h2>{t('practice.wrongTitle', { count: wrongIds.length })}</h2>
            <ol>
              {wrongIds.map((id) => {
                const missed = deck.items.find((one) => one.id === id)
                if (!missed) return null
                const spoken = deck.words.get(id)
                const answer = formatExpectedAnswer(missed)
                return (
                  <li key={id}>
                    <span className="practice-review-stem">
                      {spoken?.stem?.length ? <DocView content={spoken.stem} /> : missed.prompt}
                    </span>
                    {answer ? <span className="practice-review-answer">{answer}</span> : null}
                  </li>
                )
              })}
            </ol>
            {!isHomework && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  // Csak a hibásak: ugyanaz a pakli, kiszűrve a jól megválaszoltak.
                  setSubset(wrongIds)
                  setWrongIds([])
                  setResults([])
                  setIndex(0)
                  setVerdict(null)
                  setTyped([])
                  setPicked([])
                  setLinks([])
                  setActivePrompt(null)
                  setDone(false)
                }}
              >
                {t('practice.onlyWrong')}
              </button>
            )}
          </div>
        ) : null}
        {previous.length > 0 ? (
          <div className="practice-history">
            <h2>{t('practice.history')}</h2>
            <ol>
              {previous.slice(0, 5).map((entry) => (
                <li key={entry.at}>
                  <span className="practice-history-when">
                    {new Date(entry.at).toLocaleDateString('hu-HU', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <span className="practice-history-score">{practiceResultText(entry)}</span>
                </li>
              ))}
            </ol>
            {previous.length >= 5 ? <p className="practice-hint">{t('practice.historyMore')}</p> : null}
          </div>
        ) : null}
        <p className="practice-hint">{t('practice.doneHint')}</p>
        {deck.skipped > 0 ? (
          <p className="practice-hint">{t('practice.skipped', { count: deck.skipped })}</p>
        ) : null}
        <div className="practice-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              setSubset(null)
              setWrongIds([])
              setIndex(0)
              setResults([])
              setVerdict(null)
              setTyped([])
              setPicked([])
              setLinks([])
              setActivePrompt(null)
              setDone(false)
            }}
          >
            {t('practice.again')}
          </button>
          <button
            type="button"
            className="secondary-button"
            title={shareText}
            data-share-text={shareText}
            onClick={() => void share()}
          >
            {shared ? t('practice.shared') : t('practice.share')}
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => navigate(`/jatek?bank=${encodeURIComponent(bank.id)}&mod=kartya`)}
          >
            {t('practice.flashcards')}
          </button>
        </div>
      </main>
    )
  }

  const question = items[Math.min(index, total - 1)]
  const words = deck.words.get(question.id)
  const kind = practiceQuestionKind(question)
  const correctChoices = question.correctChoices ?? [question.correct]
  const gapCount = question.blanks?.length ?? 1
  const promptCount = question.prompts?.length ?? 0
  const currentLinks = Array.from({ length: promptCount }, (_, i) => links[i] ?? null)

  /**
   * Az eredmény megosztása: mobilon a rendszer megosztója, asztali gépen a
   * vágólap. A szöveg a diák telefonszámára megy, nem szerverre.
   */
  const share = async () => {
    const text = shareText
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text })
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        setShared(true)
        setTimeout(() => setShared(false), 3000)
      }
    } catch {
      // A felhasználó elvetette a megosztást: nincs mit tenni.
    }
  }

  const judge = (answer: { choices?: number[]; texts?: string[] }) => {
    if (verdict !== null) return
    const isRight = judgePracticeAnswer(question, answer)
    setVerdict(isRight)
    setResults((all) => [...all, isRight])
    setOutcomes((all) => [...all, { id: question.id, outcome: isRight ? 'R' : 'W' }])
    if (!isRight) setWrongIds((all) => (all.includes(question.id) ? all : [...all, question.id]))
  }

  const next = () => {
    setVerdict(null)
    setTyped([])
    setPicked([])
    setLinks([])
    setActivePrompt(null)
    if (index + 1 >= total) {
      const finishedAt = Date.now()
      setCompletedAt(finishedAt)
      // A diák meg tudja mutatni az iskolában: az eredmény a telefonon marad.
      const saved = savePracticeResult({
        bankId: bank.id,
        name: homeworkMeta?.title ?? bank.name,
        right: results.filter(Boolean).length,
        total: results.length,
        at: finishedAt,
      })
      setPrevious(practiceResultsFor(bank.id, saved))
      setDone(true)
    } else setIndex(index + 1)
  }

  const canCheck =
    kind === 'multi'
      ? picked.length > 0
      : kind === 'order'
        ? picked.length === question.choices.length
        : kind === 'match'
          ? currentLinks.length === promptCount && currentLinks.every((linked) => linked !== null)
          : kind === 'text'
            ? Array.from({ length: gapCount }, (_, i) => (typed[i] ?? '').trim()).every(Boolean)
            : false

  return (
    <main className="practice">
      <header className="practice-bar">
        <span className="practice-name">{bank.name}</span>
        <span className="practice-count">{t('practice.of', { index: index + 1, total })}</span>
        <span className="practice-tally">
          {t('practice.tally', { right, answered: results.length })}
        </span>
        {/* Az előző eredmény már az elején látszik: a diák meg tudja mutatni. */}
        {index === 0 && results.length === 0 && previous.length > 0 ? (
          <span className="practice-last">
            {t('practice.lastTime', { result: practiceResultText(previous[0]) })}
          </span>
        ) : null}
      </header>

      <section className="practice-card">
        <h2 className="practice-stem">
          {words?.stem ? <DocView content={words.stem} /> : question.prompt}
        </h2>

        {kind === 'match' && question.prompts ? (
          <div className="practice-prompts">
            <p className="practice-hint">{t('game.student.matchHint')}</p>
            {question.prompts.map((prompt, promptIndex) => {
              const linked = currentLinks[promptIndex] ?? null
              const expected = verdict !== null ? (question.matches?.[promptIndex] ?? null) : null
              return (
                <button
                  key={promptIndex}
                  type="button"
                  className="practice-prompt"
                  data-active={activePrompt === promptIndex ? 'yes' : 'no'}
                  data-right={expected === null ? undefined : expected === linked ? 'yes' : 'no'}
                  disabled={verdict !== null}
                  onClick={() => {
                    if (linked !== null && activePrompt !== promptIndex) {
                      setLinks((current) => {
                        const copy = Array.from({ length: promptCount }, (_, i) => current[i] ?? null)
                        copy[promptIndex] = null
                        return copy
                      })
                      setActivePrompt(promptIndex)
                      return
                    }
                    setActivePrompt((current) => (current === promptIndex ? null : promptIndex))
                  }}
                >
                  <span className="practice-prompt-text">
                    {words?.prompts?.[promptIndex] ? <DocView content={words.prompts[promptIndex]} /> : prompt}
                  </span>
                  <span className="practice-prompt-link">
                    {linked === null ? '·' : ('ABCD'[linked] ?? linked + 1)}
                    {expected !== null && expected !== linked
                      ? ` → ${'ABCD'[expected] ?? expected + 1}`
                      : ''}
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}

        {kind === 'order' ? (
          <p className="practice-hint">{t('game.student.orderHint')}</p>
        ) : null}

        {kind !== 'text' ? (
          <ul className="practice-choices">
            {question.choices.map((choice, choiceIndex) => {
              const isPicked =
                kind === 'match'
                  ? currentLinks.includes(choiceIndex)
                  : picked.includes(choiceIndex)
              const isRight =
                kind === 'single' || kind === 'multi'
                  ? correctChoices.includes(choiceIndex)
                  : false
              const show = verdict !== null
              const badge =
                kind === 'order' && picked.includes(choiceIndex)
                  ? String(picked.indexOf(choiceIndex) + 1)
                  : ('ABCD'[choiceIndex] ?? String(choiceIndex + 1))
              return (
                <li key={choiceIndex}>
                  <button
                    type="button"
                    className={
                      'practice-choice' +
                      (isPicked ? ' is-picked' : '') +
                      (show && isRight ? ' is-right' : '') +
                      (show && (kind === 'single' || kind === 'multi') && isPicked && !isRight ? ' is-wrong' : '')
                    }
                    data-tone-index={choiceIndex % 4}
                    aria-pressed={isPicked}
                    disabled={verdict !== null}
                    onClick={() => {
                      if (kind === 'match') {
                        const target = activePrompt ?? currentLinks.findIndex((linked) => linked === null)
                        if (target < 0) return
                        const nextLinks = [...currentLinks]
                        const taken = nextLinks.indexOf(choiceIndex)
                        if (taken >= 0) nextLinks[taken] = null
                        nextLinks[target] = choiceIndex
                        setLinks(nextLinks)
                        const nextEmpty = nextLinks.findIndex((linked) => linked === null)
                        setActivePrompt(nextEmpty >= 0 ? nextEmpty : null)
                        return
                      }
                      if (kind === 'multi' || kind === 'order') {
                        setPicked((all) =>
                          all.includes(choiceIndex)
                            ? all.filter((one) => one !== choiceIndex)
                            : [...all, choiceIndex],
                        )
                        return
                      }
                      setPicked([choiceIndex])
                      judge({ choices: [choiceIndex] })
                    }}
                  >
                    <span className="practice-letter">{badge}</span>
                    <span>{words?.choices[choiceIndex] ? <DocView content={words.choices[choiceIndex]} /> : choice}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <form
            className="practice-answer"
            onSubmit={(event) => {
              event.preventDefault()
              if (canCheck) judge({ texts: Array.from({ length: gapCount }, (_, i) => (typed[i] ?? '').trim()) })
            }}
          >
            {gapCount > 1 ? (
              <p className="practice-hint">{t('game.student.fillHint', { count: gapCount })}</p>
            ) : null}
            {Array.from({ length: gapCount }, (_, gapIndex) => {
              const value = typed[gapIndex] ?? ''
              const expectedList = question.blanks
                ? acceptedAnswersOf(question.blanks[gapIndex] ?? '')
                : (question.accepted ?? [])
              const gapRight = verdict !== null ? textIsRight(value, expectedList) : undefined
              return (
                <label key={gapIndex} className="practice-gap" data-right={gapRight === undefined ? undefined : gapRight ? 'yes' : 'no'}>
                  {gapCount > 1 ? <span className="practice-gap-number">{gapIndex + 1}.</span> : null}
                  <input
                    autoComplete="off"
                    value={value}
                    onChange={(event) => {
                      const copy = [...typed]
                      copy[gapIndex] = event.target.value
                      setTyped(copy)
                    }}
                    disabled={verdict !== null}
                    placeholder={t('practice.typeAnswer')}
                    aria-label={gapCount > 1 ? `${gapIndex + 1}. ${t('practice.typeAnswer')}` : t('practice.typeAnswer')}
                  />
                </label>
              )
            })}
            <button type="submit" className="primary-button" disabled={verdict !== null || !canCheck}>
              {t('practice.check')}
            </button>
          </form>
        )}

        {verdict !== null ? (
          <div className="practice-verdict" data-right={verdict ? 'true' : 'false'}>
            <strong>{verdict ? t('practice.right') : t('practice.wrong')}</strong>
            {!verdict && kind === 'text' ? (
              <span>{t('practice.accepted', { answer: formatExpectedAnswer(question) })}</span>
            ) : null}
            {!verdict && kind === 'order' ? (
              <span>{t('game.student.orderWrong', { order: formatExpectedAnswer(question) })}</span>
            ) : null}
            {!verdict && kind === 'match' ? (
              <span>{formatExpectedAnswer(question)}</span>
            ) : null}
            {question.explanation ? <span className="practice-why">{question.explanation}</span> : null}
          </div>
        ) : null}
      </section>

      <div className="practice-actions">
        {(kind === 'multi' || kind === 'order' || kind === 'match') && verdict === null ? (
          <button
            type="button"
            className="primary-button"
            disabled={!canCheck}
            onClick={() =>
              judge({
                choices: kind === 'match' ? currentLinks.map((linked) => linked ?? -1) : picked,
              })
            }
          >
            {t('practice.check')}
          </button>
        ) : null}
        {verdict !== null ? (
          <button type="button" className="primary-button" onClick={next}>
            {index + 1 >= total ? t('practice.finish') : t('practice.next')}
          </button>
        ) : null}
        <button type="button" className="secondary-button" onClick={() => navigate('/question-banks')}>
          {t('practice.leave')}
        </button>
      </div>
    </main>
  )
}

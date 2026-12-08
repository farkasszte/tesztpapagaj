import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../i18n/index'
import { GameLobby } from './lobby'
import { gameMessage } from './messages'
import type { PlayableWords } from './projection'
import { connectRoom, type RoomConnection } from './room-client'
import { newRoomCode, spacedRoomCode } from './room-protocol'
import { createTorpedoSession, TorpedoEngine } from './torpedo/engine'
import type { TorpedoSettings, TorpedoTeamId } from './torpedo/types'
import { buildTorpedoStudentView } from './torpedo/views'
import { TorpedoStage } from './torpedo-stage'
import type { Question } from './types'

type Seat = { playerId: string; secret: string; nickname: string }

/**
 * A Torpedó mód diák-eszközös szobája: a tanár böngészője futtatja a motort,
 * a diákok két csapatba osztva válaszolnak és szavaznak a célpontokra a telefonjukon.
 */
export function TorpedoDevices({
  title,
  questions,
  words,
  settings,
  onExit,
}: {
  title: string
  questions: Question[]
  words: Map<string, PlayableWords>
  settings: Partial<TorpedoSettings>
  onExit: () => void
}) {
  const t = useT()
  const [code] = useState(() => newRoomCode())
  const [engine] = useState(
    () =>
      new TorpedoEngine(
        createTorpedoSession({
          code,
          title,
          questions,
          settings,
          noDevices: false,
        }),
      ),
  )
  const [, bump] = useReducer((count: number) => count + 1, 0)
  const [status, setStatus] = useState<'connecting' | 'open' | 'closed' | 'denied'>('connecting')
  const [problem, setProblem] = useState<string | null>(null)
  const [started, setStarted] = useState(false)

  const connection = useRef<RoomConnection | null>(null)
  const seats = useRef(new Map<string, string>())
  const lastSeq = useRef(-1)

  const viewOf = useCallback(
    (playerId: string) => buildTorpedoStudentView(engine.session, playerId, Date.now()),
    [engine],
  )

  const broadcast = useCallback(() => {
    const live = connection.current
    if (!live?.open) return
    for (const [relayId, playerId] of seats.current) {
      const view = viewOf(playerId)
      if (view) live.send({ kind: 'view', view }, relayId)
    }
  }, [viewOf])

  const pendingBroadcast = useRef(false)
  const broadcastTimer = useRef<number | null>(null)
  const broadcastSoon = useCallback(() => {
    if (broadcastTimer.current !== null) {
      pendingBroadcast.current = true
      return
    }
    broadcast()
    broadcastTimer.current = window.setTimeout(() => {
      broadcastTimer.current = null
      if (pendingBroadcast.current) {
        pendingBroadcast.current = false
        broadcastSoon()
      }
    }, 150)
  }, [broadcast])

  useEffect(
    () => () => {
      if (broadcastTimer.current !== null) window.clearTimeout(broadcastTimer.current)
    },
    [],
  )

  useEffect(() => {
    const live = connectRoom({
      code,
      role: 'host',
      handlers: {
        status: setStatus,
        denied: (reason) => setProblem(t(`game.devices.denied.${reason}` as never)),
        welcome: () => {
          setProblem(null)
          broadcast()
        },
        left: (relayId) => {
          const playerId = seats.current.get(relayId)
          seats.current.delete(relayId)
          if (playerId) engine.setConnected(playerId, false)
          bump()
        },
        reply: (from, payload) => {
          const message = payload as
            | { kind: 'join'; nickname: string; playerId?: string; secret?: string; avatar?: string }
            | { kind: 'avatar'; seed?: string }
            | { kind: 'team'; teamId: TorpedoTeamId }
            | { kind: 'answer'; choice?: number; choices?: number[]; texts?: string[] }
            | { kind: 'aim'; col: number; row: number }

          if (message?.kind === 'join') {
            const result = engine.join({
              ...(message.playerId ? { playerId: message.playerId } : {}),
              ...(message.secret ? { secret: message.secret } : {}),
              nickname: message.nickname ?? '',
              ...(message.avatar ? { avatar: message.avatar } : {}),
            })
            if (!result.ok) {
              live.send({ kind: 'refused', message: gameMessage(result.message) }, from)
              return
            }
            seats.current.set(from, result.player.id)
            const seat: Seat = {
              playerId: result.player.id,
              secret: result.player.secret,
              nickname: result.player.nickname,
            }
            live.send({ kind: 'seat', ...seat }, from)
            const view = viewOf(result.player.id)
            if (view) live.send({ kind: 'view', view }, from)
            bump()
            broadcastSoon()
            return
          }

          const playerId = seats.current.get(from)
          if (!playerId) return

          if (message.kind === 'avatar') {
            if (message.seed) engine.setAvatar(playerId, message.seed)
            bump()
            broadcastSoon()
            return
          }

          const result =
            message.kind === 'team'
              ? engine.chooseTeam(playerId, message.teamId)
              : message.kind === 'answer'
                ? engine.submitAnswer(
                    playerId,
                    message.choices ?? (typeof message.choice === 'number' ? [message.choice] : []),
                    message.texts ?? [],
                  )
                : message.kind === 'aim'
                  ? engine.castAimVote(playerId, message.col, message.row)
                  : null

          if (result && !result.ok) {
            live.send({ kind: 'note', message: gameMessage(result.message), at: Date.now() }, from)
            return
          }

          bump()
          broadcastSoon()
        },
      },
    })
    connection.current = live
    return () => live.leave()
  }, [broadcast, broadcastSoon, code, engine, t, viewOf])

  useEffect(() => {
    const timer = setInterval(() => {
      if (engine.tick()) bump()
      if (engine.session.seq !== lastSeq.current) {
        lastSeq.current = engine.session.seq
        broadcast()
        bump()
      }
    }, 350)
    return () => clearInterval(timer)
  }, [broadcast, engine])

  const teamNameOf = (teamId: TorpedoTeamId) => engine.session.settings.teams.names[teamId === 'a' ? 0 : 1]

  if (started) {
    return createPortal(
      <TorpedoStage
        title={title}
        questions={questions}
        words={words}
        settings={settings}
        onExit={onExit}
        engine={engine}
        status={
          <>
            <span className="gq-pin">{spacedRoomCode(code)}</span>
            <span className="gq-players">
              {t('game.devices.joined', { count: engine.session.players.filter((p) => p.connected).length })}
            </span>
          </>
        }
      />,
      document.body,
    )
  }

  return (
    <GameLobby
      code={code}
      status={status}
      problem={problem}
      startDisabled={engine.session.players.filter((p) => p.connected).length === 0}
      players={engine.session.players.map((player) => ({
        id: player.id,
        nickname: player.nickname,
        connected: player.connected,
        teamName: teamNameOf(player.teamId),
      }))}
      onKick={(playerId) => {
        if (!engine.kick(playerId).ok) return
        const entry = [...seats.current].find(([, id]) => id === playerId)
        if (entry) {
          connection.current?.send({ kind: 'refused', message: t('game.student.kicked') }, entry[0])
          seats.current.delete(entry[0])
        }
        bump()
      }}
      onStart={() => {
        if (engine.start().ok) {
          setStarted(true)
          broadcast()
        }
      }}
      onExit={onExit}
    />
  )
}

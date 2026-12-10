import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type WebSocketRoute,
} from '@playwright/test'
import type { ClientMessage, HostMessage, PeerId, RoomRole } from '../src/game/room-protocol'
import { go } from './navigate'

type Seat = { socket: WebSocketRoute; role: RoomRole }

class MockRoom {
  private readonly seats = new Map<PeerId, Seat>()
  private host: PeerId | null = null
  private counter = 0

  private players(): number {
    return [...this.seats.values()].filter((seat) => seat.role === 'player').length
  }

  handle(socket: WebSocketRoute): void {
    const id = `peer-${(this.counter += 1)}`
    socket.onMessage((raw) => {
      if (typeof raw !== 'string') return
      const message = JSON.parse(raw) as ClientMessage | HostMessage
      switch (message.type) {
        case 'hello': {
          this.seats.set(id, { socket, role: message.role })
          if (message.role === 'host') this.host = id
          socket.send(
            JSON.stringify({ type: 'welcome', id, role: message.role, players: this.players() }),
          )
          const host = this.host
          if (host && host !== id) {
            this.seats
              .get(host)
              ?.socket.send(
                JSON.stringify({ type: 'welcome', id: host, role: 'host', players: this.players() }),
              )
          }
          return
        }
        case 'ping':
          socket.send(JSON.stringify({ type: 'pong' }))
          return
        case 'view': {
          const text = JSON.stringify({ type: 'view', view: message.view })
          if (message.to === 'everyone') {
            for (const [peer, seat] of this.seats) if (peer !== id) seat.socket.send(text)
          } else {
            this.seats.get(message.to)?.socket.send(text)
          }
          return
        }
        case 'reply': {
          const host = this.host
          if (!host) return
          this.seats
            .get(host)
            ?.socket.send(JSON.stringify({ type: 'reply', from: id, view: message.view }))
          return
        }
        default:
          return
      }
    })
    socket.onClose(() => {
      this.seats.delete(id)
      const host = this.host
      if (id === host) this.host = null
      else if (host) this.seats.get(host)?.socket.send(JSON.stringify({ type: 'left', id }))
    })
  }
}

async function connectRelay(room: RoomHandle, context: BrowserContext): Promise<void> {
  await context.routeWebSocket(/\/room\/[0-9]{6}$/, (socket) => room.handle(socket))
}

class RoomHandle extends MockRoom {}

type Choice = { text: string; correct: boolean }

const multiChoice = (id: string, stem: string, choices: Choice[]) => ({
  id,
  type: 'multiple-choice' as const,
  columns: 2 as const,
  doc: {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: stem }] },
      {
        type: 'multipleChoice',
        content: choices.map((choice, index) => ({
          type: 'multipleChoiceChoice',
          attrs: { id: `${id}-${index}`, correct: choice.correct },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: choice.text }] }],
        })),
      },
    ],
  },
})

async function seedBank(page: Page, name: string, questions: ReturnType<typeof multiChoice>[]) {
  await go(page, '/about')
  await expect(page.getByRole('heading', { name: 'About' })).toBeVisible()
  await page.evaluate(
    async (given) => {
      const { createQuestionBankWorkspaceService } = (await import(
        /* @vite-ignore */ ('/src/bank/question-bank-workspaces.ts' as string)
      )) as typeof import('../src/bank/question-bank-workspaces')
      const banks = createQuestionBankWorkspaceService()
      const bank = await banks.create()
      await banks.commit(bank.id, { kind: 'rename', name: given.name })
      await banks.commit(bank.id, { kind: 'create-questions', questions: given.questions as never })
    },
    { name, questions },
  )
}

test('Torpedó kivetítés: két csapat, válasz felfedés, lövés engedélyezése és találati kör', async ({ page }) => {
  await seedBank(page, 'Torpedó bank', [
    multiChoice('t1', 'Melyik a fővárosunk?', [
      { text: 'Szeged', correct: false },
      { text: 'Budapest', correct: true },
    ]),
  ])

  await go(page, '/jatek')
  await page.getByRole('button', { name: /Battleship|Torpedó/i }).click()

  await page.getByLabel(/Team A|1\. csapat/i).fill('Alfa')
  await page.getByLabel(/Team B|2\. csapat/i).fill('Béta')
  await page.getByRole('button', { name: /Start|Indítás/i }).click()

  const stage = page.getByRole('dialog', { name: /Battleship|Torpedó/i })
  await expect(stage).toBeVisible()
  await expect(stage.getByText('Alfa')).toBeVisible()
  await expect(stage.getByText('Béta')).toBeVisible()

  // Asztali szélességen a két tábla bal és jobb oldalon áll, a kérdés pedig közöttük fér el.
  const boxA = await stage.getByRole('region', { name: 'Alfa' }).boundingBox()
  const boxB = await stage.getByRole('region', { name: 'Béta' }).boundingBox()
  const boxQ = await stage.locator('.gq-torpedo-question').boundingBox()
  const showBtn = stage.getByRole('button', { name: /Show the answer|Mutasd a választ/i })
  const boxShow = await showBtn.boundingBox()
  const viewport = page.viewportSize()!
  expect(boxA && boxB && boxQ && boxShow).toBeTruthy()
  expect(boxA!.x + boxA!.width).toBeLessThanOrEqual(boxQ!.x + 4)
  expect(boxQ!.x + boxQ!.width).toBeLessThanOrEqual(boxB!.x + 4)
  expect(boxShow!.y + boxShow!.height).toBeLessThanOrEqual(viewport.height)

  // Kérdés felfedése, majd Alfa jó választ kap -> 1 lövés
  await stage.getByRole('button', { name: /Show the answer|Mutasd a választ/i }).click()
  await stage.getByRole('button', { name: /Alfa.*Shoot|Alfa jó/i }).click()

  // Célzási fázisban Alfa lő Béta B2 mezőjére
  await stage.getByRole('button', { name: 'Béta B2' }).click()
  await expect(stage.getByText(/B2/)).toBeVisible()

  // Végeredmény megnyitása
  await stage.getByRole('button', { name: /Show final result|Végeredmény/i }).click()
  await expect(stage.getByRole('heading')).toBeVisible()
})

test('Torpedó diák-eszközökkel: csak a helyes csapat szavazhat a célpontra és a tanár elsüti', async ({ page }) => {
  await seedBank(page, 'Torpedó eszközös', [
    multiChoice('td1', 'Mennyi 3 × 3?', [
      { text: '6', correct: false },
      { text: '9', correct: true },
    ]),
  ])
  const room = new RoomHandle()
  await connectRelay(room, page.context())

  await go(page, '/jatek')
  await page.getByRole('button', { name: /Battleship|Torpedó/i }).click()
  await page.getByRole('checkbox', { name: /Students on their own devices|Diákok a saját eszközükön/i }).check()
  await page.getByLabel(/Team assignment|Csapatbeosztás/i).selectOption('manual')
  await page.getByRole('button', { name: /^Start$|^Indítás$/i }).click()

  const code = (await page.locator('.gq-lobby-code').innerText()).replace(/\D/g, '')
  expect(code).toHaveLength(6)

  const annaCtx = await page.context().browser()!.newContext()
  const benceCtx = await page.context().browser()!.newContext()
  await connectRelay(room, annaCtx)
  await connectRelay(room, benceCtx)
  const anna = await annaCtx.newPage()
  const bence = await benceCtx.newPage()

  await anna.goto(new URL(`/jatek?kod=${code}`, page.url()).toString())
  await anna.locator('input').first().fill('Anna')
  await anna.getByRole('button', { name: /Join|Belépés/i }).click()

  await bence.goto(new URL(`/jatek?kod=${code}`, page.url()).toString())
  await bence.locator('input').first().fill('Bence')
  await bence.getByRole('button', { name: /Join|Belépés/i }).click()

  // Manuális csapatválasztás: Anna Kék flottában marad, Bence a Vörös flottát választja
  await expect(anna.getByRole('button', { name: /Blue Fleet|Kék flotta/i })).toBeVisible()
  await anna.getByRole('button', { name: /Blue Fleet|Kék flotta/i }).click()
  await bence.getByRole('button', { name: /Red Fleet|Vörös flotta/i }).click()

  await page.getByRole('button', { name: /Start the game|Játék indítása/i }).click()

  // Anna jó választ ad (9), Bence rosszat (6) -> automatikus felfedés
  await anna.getByRole('button', { name: /9/ }).click()
  await bence.getByRole('button', { name: /6/ }).click()

  await expect(anna.getByText(/unlocked a shot|lövést szerzett/i)).toBeVisible()
  await expect(bence.getByText(/No shot|nem lőhettek/i)).toBeVisible()

  // Tanár továbblép a célzásba: Anna szavazhat C3-ra, Bence nem tud célozni
  const stage = page.getByRole('dialog', { name: /Battleship|Torpedó/i })
  await stage.getByRole('button', { name: /Aim shots|Célzás indítása/i }).click()

  await anna.getByRole('button', { name: /C3$/ }).click()
  await expect(anna.getByText(/C3/)).toBeVisible()
  await expect(bence.getByText(/aiming|céloz/i)).toBeVisible()

  // A tanár elsüti Anna csapatának C3-as szavazatát
  await stage.getByRole('button', { name: /Fire .*C3|C3/ }).first().click()
  await expect(stage.getByRole('button', { name: /Show final result|Végeredmény/i })).toBeVisible()

  await annaCtx.close()
  await benceCtx.close()
})

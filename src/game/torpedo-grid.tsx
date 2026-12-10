import { useT } from '../i18n/index'
import { coordKey, coordLabel } from './torpedo/board'
import { TORPEDO_COLS, type Coord, type TorpedoTeamId } from './torpedo/types'
import type { TorpedoBoardView } from './torpedo/views'

/**
 * Egy 6×6-os Torpedó-rács (A–F, 1–6). Megjeleníti az elsüllyedt (és felfedett
 * esetben az összes) hajót, a találatokat és mellélövéseket, valamint az élő
 * csapatszavazatokat. Ha `interactive` igaz, az üres mezőkre kattintva lőni
 * vagy célozni lehet.
 */
export function TorpedoGrid({
  board,
  tone,
  interactive = false,
  selectedCoord = null,
  onSelectCell,
  label,
}: {
  board: TorpedoBoardView
  tone: TorpedoTeamId
  interactive?: boolean
  selectedCoord?: Coord | null
  onSelectCell?: (col: number, row: number) => void
  label: string
}) {
  const t = useT()
  const shotMap = new Map(board.shots.map((shot) => [coordKey(shot.col, shot.row), shot]))
  const shipMap = new Map<string, { sunk: boolean }>()
  for (const ship of board.ships) {
    for (const cell of ship.cells) {
      shipMap.set(coordKey(cell.col, cell.row), { sunk: ship.sunk })
    }
  }
  const voteMap = new Map(board.votes.map((vote) => [coordKey(vote.col, vote.row), vote.count]))
  const rows = Array.from({ length: board.size }, (_, index) => index)
  const cols = Array.from({ length: board.size }, (_, index) => index)

  return (
    <div className="gq-torpedo-grid-wrap" data-team={tone} role="region" aria-label={label}>
      <div
        className="gq-torpedo-grid"
        data-interactive={interactive ? 'yes' : 'no'}
        style={{ ['--torpedo-cols' as string]: board.size }}
      >
        <div className="gq-torpedo-corner" aria-hidden="true" />
        {cols.map((col) => (
          <div key={`h-${col}`} className="gq-torpedo-axis" aria-hidden="true">
            {TORPEDO_COLS[col]}
          </div>
        ))}
        {rows.map((row) => (
          <div key={`row-${row}`} className="gq-torpedo-row">
            <div className="gq-torpedo-axis" aria-hidden="true">
              {row + 1}
            </div>
            {cols.map((col) => {
              const key = coordKey(col, row)
              const shot = shotMap.get(key)
              const ship = shipMap.get(key)
              const votes = voteMap.get(key) ?? 0
              const isSelected = selectedCoord?.col === col && selectedCoord?.row === row
              const state = shot ? shot.result : ship ? 'ship' : 'empty'
              const coordText = coordLabel(col, row)
              const cellDisabled = !interactive || !!shot

              if (interactive && !shot && onSelectCell) {
                return (
                  <button
                    key={key}
                    type="button"
                    className="gq-torpedo-cell"
                    data-state={state}
                    data-ship={ship ? 'yes' : 'no'}
                    data-sunk={ship?.sunk ? 'yes' : 'no'}
                    data-selected={isSelected ? 'yes' : 'no'}
                    data-coord={coordText}
                    disabled={cellDisabled}
                    aria-label={`${label} ${coordText}`}
                    onClick={() => onSelectCell(col, row)}
                  >
                    {votes > 0 ? <span className="gq-torpedo-vote">{votes}</span> : null}
                  </button>
                )
              }

              return (
                <div
                  key={key}
                  className="gq-torpedo-cell"
                  data-state={state}
                  data-ship={ship ? 'yes' : 'no'}
                  data-sunk={ship?.sunk ? 'yes' : 'no'}
                  data-selected={isSelected ? 'yes' : 'no'}
                  data-coord={coordText}
                  aria-label={`${coordText}: ${state === 'hit' ? t('game.torpedo.hitsCount', { hits: 1, total: 1 }) : state}`}
                >
                  {shot?.result === 'miss' ? (
                    <span className="gq-torpedo-mark" aria-hidden="true">·</span>
                  ) : shot ? (
                    <span className="gq-torpedo-mark" aria-hidden="true">✕</span>
                  ) : votes > 0 ? (
                    <span className="gq-torpedo-vote">{votes}</span>
                  ) : null}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

const SHY = '\u00AD'

const VOWELS = new Set([
  'a',
  'á',
  'e',
  'é',
  'i',
  'í',
  'o',
  'ó',
  'ö',
  'ő',
  'u',
  'ú',
  'ü',
  'ű',
])

const DOUBLED_MULTI = [
  'ddzs',
  'ccs',
  'ddz',
  'ggy',
  'lly',
  'nny',
  'ssz',
  'tty',
  'zzs',
] as const

const MULTI_CONSONANTS = ['dzs', 'cs', 'dz', 'gy', 'ly', 'ny', 'sz', 'ty', 'zs'] as const

const NON_LETTER_WORD_SKIP = /^https?:\/\/|^www\.|@|_|[0-9]/i

type Unit = {
  start: number
  end: number
  kind: 'V' | 'C' | 'DC'
}

function isVowel(ch: string): boolean {
  return VOWELS.has(ch)
}

/**
 * Fonológiai egységekre bontja a magyar szót (AkH. 223–228.):
 * magánhangzókra (`V`), többjegyű mássalhangzó-kapcsolatokra (`C`), valamint
 * magánhangzók közt álló hosszú többjegyű mássalhangzókra (`DC`, pl. `ssz`, `nny`).
 */
function tokenizeUnits(lower: string): Unit[] {
  const units: Unit[] = []
  let i = 0
  while (i < lower.length) {
    const ch = lower[i]!
    if (isVowel(ch)) {
      units.push({ start: i, end: i + 1, kind: 'V' })
      i += 1
      continue
    }

    const prevIsVowel = units.length > 0 && units[units.length - 1]!.kind === 'V'
    if (prevIsVowel) {
      let doubled: string | null = null
      for (const seq of DOUBLED_MULTI) {
        if (lower.startsWith(seq, i)) {
          doubled = seq
          break
        }
      }
      if (doubled) {
        const after = lower[i + doubled.length]
        // Ha két magánhangzó között áll a hosszú többjegyű betű (pl. `asszony`),
        // Unicode feltételes kötőjellel nem szétírható `asz-szony`-ra, ezért nem
        // szúrunk közé hibás törést; ha mássalhangzó követi (`összhang`), a
        // kapcsolat egyben marad és utána válik el (`össz-hang`).
        units.push({
          start: i,
          end: i + doubled.length,
          kind: after !== undefined && isVowel(after) ? 'DC' : 'C',
        })
        i += doubled.length
        continue
      }
    }

    let multi: string | null = null
    for (const seq of MULTI_CONSONANTS) {
      if (lower.startsWith(seq, i)) {
        multi = seq
        break
      }
    }
    if (multi) {
      units.push({ start: i, end: i + multi.length, kind: 'C' })
      i += multi.length
      continue
    }

    units.push({ start: i, end: i + 1, kind: 'C' })
    i += 1
  }
  return units
}

/**
 * Egyetlen magyar szóba feltételes elválasztójeleket (`\u00AD`) tesz a magyar
 * helyesírás szabályai szerint. Rövid szavakhoz, mozaikszavakhoz és kevert
 * kis-nagybetűs (camelCase) azonosítókhoz nem nyúl.
 */
export function hyphenateHungarianWord(word: string): string {
  if (word.length < 5) return word
  // Rövid csupa nagybetűs mozaikszó (pl. HTML, DNS, SZTE) érintetlen marad.
  if (/^[A-ZÁÉÍÓÖŐÚÜŰ]+$/.test(word) && word.length <= 5) return word
  // Programozói / kevert nagybetűs azonosító (pl. DocView, iPhone) érintetlen marad.
  if (/[a-záéíóöőúüű][A-ZÁÉÍÓÖŐÚÜŰ]/.test(word)) return word

  const lower = word.toLocaleLowerCase('hu')
  const units = tokenizeUnits(lower)
  const vowelIndexes: number[] = []
  for (let u = 0; u < units.length; u += 1) {
    if (units[u]!.kind === 'V') vowelIndexes.push(u)
  }
  if (vowelIndexes.length < 2) return word

  const breaks: number[] = []
  for (let idx = 0; idx + 1 < vowelIndexes.length; idx += 1) {
    const vi = vowelIndexes[idx]!
    const vj = vowelIndexes[idx + 1]!

    let splitAt: number | null = null
    if (vj === vi + 1) {
      // Két magánhangzó találkozásánál elválik (e-lő-í-rás).
      splitAt = units[vj]!.start
    } else if (vj === vi + 2) {
      // Egy mássalhangzó a második szótaghoz kerül (ta-nu-ló, ma-gyar).
      // Hosszú többjegyű magánhangzók közt (`asszony`) kimarad, hogy ne legyen hibás `as-szony`.
      const between = units[vi + 1]!
      if (between.kind !== 'DC') splitAt = between.start
    } else {
      // Két vagy több mássalhangzó közül csak az utolsó megy át a következő szótagba.
      const last = units[vj - 1]!
      if (last.kind !== 'DC') splitAt = last.start
    }

    if (splitAt !== null && splitAt >= 2 && word.length - splitAt >= 2) {
      breaks.push(splitAt)
    }
  }

  if (breaks.length === 0) return word

  let out = ''
  let prev = 0
  for (const pos of breaks) {
    if (pos <= prev) continue
    out += word.slice(prev, pos) + SHY
    prev = pos
  }
  out += word.slice(prev)
  return out
}

const HUNGARIAN_ACCENTS = /[áéíóöőúüűÁÉÍÓÖŐÚÜŰ]/

/**
 * Szövegben minden magyar/latin betűs szót feltételes elválasztójelekkel lát el,
 * miközben az URL-eket, számokat, aláhúzásos azonosítókat és meglévő szóközöket
 * változatlanul hagyja.
 *
 * Ha az alkalmazás felülete angol nyelvű (`lang="en"`), csak akkor alkalmazza a
 * magyar elválasztást, ha a szövegben magyar ékezetes betű szerepel — így az
 * angol nyelvű tesztsorok (`Oxygen`, `Carbon dioxide`) érintetlenek maradnak.
 */
export function hyphenateHungarian(text: string): string {
  if (!text) return text
  const docLang = typeof document !== 'undefined' ? document.documentElement.lang : 'hu'
  if (docLang && !docLang.toLowerCase().startsWith('hu') && !HUNGARIAN_ACCENTS.test(text)) {
    return text
  }
  return text.replace(/[^\s]+/g, (token) => {
    if (NON_LETTER_WORD_SKIP.test(token)) return token
    return token.replace(/[A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüű]{5,}/g, hyphenateHungarianWord)
  })
}

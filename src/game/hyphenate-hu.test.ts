import { describe, expect, test } from 'bun:test'
import { hyphenateHungarian, hyphenateHungarianWord } from './hyphenate-hu'

const show = (text: string) => text.replace(/\u00AD/g, '-')

describe('Magyar helyesírás szerinti elválasztás', () => {
  test('egyszerű szótaghatárok és kétjegyű/háromjegyű mássalhangzók', () => {
    expect(show(hyphenateHungarianWord('folyamatos'))).toBe('fo-lya-ma-tos')
    expect(show(hyphenateHungarianWord('tanulókra'))).toBe('ta-nu-lók-ra')
    expect(show(hyphenateHungarianWord('magyar'))).toBe('ma-gyar')
    expect(show(hyphenateHungarianWord('kesztyű'))).toBe('kesz-tyű')
    expect(show(hyphenateHungarianWord('rendszer'))).toBe('rend-szer')
    expect(show(hyphenateHungarianWord('menedzser'))).toBe('me-ne-dzser')
    expect(show(hyphenateHungarianWord('egészség'))).toBe('egész-ség')
  })

  test('magánhangzó-találkozások és több mássalhangzó csoportjai', () => {
    expect(show(hyphenateHungarianWord('adminisztratív'))).toBe('ad-mi-niszt-ra-tív')
    expect(show(hyphenateHungarianWord('előírások'))).toBe('elő-í-rá-sok')
    expect(show(hyphenateHungarianWord('összhang'))).toBe('össz-hang')
    expect(show(hyphenateHungarianWord('megszentségteleníthetetlenségeskedéseitekért'))).toBe(
      'meg-szent-ség-te-le-nít-he-tet-len-sé-ges-ke-dé-se-i-te-kért',
    )
  })

  test('hosszú többjegyű mássalhangzónál magánhangzók közt nem szúr hibás törést', () => {
    expect(show(hyphenateHungarianWord('asszony'))).toBe('asszony')
    expect(show(hyphenateHungarianWord('hattyú'))).toBe('hattyú')
    expect(show(hyphenateHungarianWord('hosszúság'))).toBe('hosszú-ság')
  })

  test('rövid szavakat, számokat, URL-t, camelCase-t és rövidítéseket érintetlenül hagy', () => {
    expect(hyphenateHungarian('B2 H2O 100% HTML DocView és/vagy https://tesztpapagaj.hu/szabalyok')).toBe(
      'B2 H2O 100% HTML DocView és/vagy https://tesztpapagaj.hu/szabalyok',
    )
    expect(show(hyphenateHungarian('Adminisztratív előírások betartása'))).toBe(
      'Ad-mi-niszt-ra-tív elő-í-rá-sok be-tar-tá-sa',
    )
  })
})

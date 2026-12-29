import { describe, expect, it } from 'vitest'
import {
  nextVulnId,
  withAutoAssignedVulnId,
} from '../../lib/app/SecvisogramPage/View/FormEditor/shared/vulnId.js'

const VULN_ID_PATTERN = /^VULN-[0-9A-Za-z._-]+$/

/** @param {(string | undefined)[]} ids */
const docWithVulnIds = (ids) => ({
  vulnerabilities: ids.map((id) => (id ? { dl_vuln_id: id } : {})),
})

describe('nextVulnId()', () => {
  it('starts with VULN-0001 for a document without vulnerabilities', () => {
    expect(nextVulnId({})).toBe('VULN-0001')
    expect(nextVulnId({ vulnerabilities: [] })).toBe('VULN-0001')
    expect(nextVulnId(undefined)).toBe('VULN-0001')
  })

  it('continues after the highest existing counter', () => {
    expect(nextVulnId(docWithVulnIds(['VULN-0001']))).toBe('VULN-0002')
    expect(nextVulnId(docWithVulnIds(['VULN-0001', 'VULN-0007']))).toBe(
      'VULN-0008',
    )
  })

  it('does not fill gaps below the highest ID', () => {
    expect(nextVulnId(docWithVulnIds(['VULN-0001', 'VULN-0003']))).toBe(
      'VULN-0004',
    )
  })

  it('may reuse the ID of a deleted last vulnerability, which is still unique in the document', () => {
    expect(nextVulnId(docWithVulnIds(['VULN-0001']))).toBe('VULN-0002')
  })

  it('ignores counters too long to be handled as a number', () => {
    const id = nextVulnId(docWithVulnIds(['VULN-' + '9'.repeat(30)]))

    expect(id).toBe('VULN-0001')
    expect(id).toMatch(VULN_ID_PATTERN)
  })

  it('ignores vulnerabilities without an ID and IDs of other schemes', () => {
    expect(
      nextVulnId(docWithVulnIds([undefined, 'VULN-CVE-1900-0001', 'VULN-abc'])),
    ).toBe('VULN-0001')
  })

  it('does not pad beyond four digits from 1000 on', () => {
    expect(nextVulnId(docWithVulnIds(['VULN-0999']))).toBe('VULN-1000')
    expect(nextVulnId(docWithVulnIds(['VULN-9999']))).toBe('VULN-10000')
  })

  it('does not hand out an ID that an action already refers to', () => {
    const doc = {
      ...docWithVulnIds(['VULN-0001']),
      document: {
        involvement: {
          actions: [{ dl_vuln_ids: ['VULN-0002', 'VULN-0005'] }],
        },
      },
    }
    expect(nextVulnId(doc)).toBe('VULN-0006')
  })

  it('tolerates malformed documents', () => {
    expect(nextVulnId({ vulnerabilities: 'x' })).toBe('VULN-0001')
    expect(nextVulnId({ vulnerabilities: [null, 1, { dl_vuln_id: 5 }] })).toBe(
      'VULN-0001',
    )
    expect(nextVulnId({ document: { involvement: { actions: 'x' } } })).toBe(
      'VULN-0001',
    )
  })

  it('returns IDs that satisfy the format of the specification', () => {
    for (const id of [
      nextVulnId({}),
      nextVulnId(docWithVulnIds(['VULN-0999'])),
    ]) {
      expect(id).toMatch(VULN_ID_PATTERN)
      expect(id.length).toBeGreaterThanOrEqual(6)
    }
  })

  it('returns IDs that are unique when applied repeatedly', () => {
    /** @type {{ vulnerabilities: { dl_vuln_id: string }[] }} */
    const doc = { vulnerabilities: [] }
    for (let i = 0; i < 25; i++) {
      doc.vulnerabilities.push({ dl_vuln_id: nextVulnId(doc) })
    }
    const ids = doc.vulnerabilities.map((v) => v.dl_vuln_id)
    expect(new Set(ids).size).toBe(25)
  })
})

describe('withAutoAssignedVulnId()', () => {
  /**
   * @param {Record<string, any>} item
   * @param {Partial<Parameters<typeof withAutoAssignedVulnId>[1]>} [overrides]
   */
  const add = (item, overrides = {}) =>
    withAutoAssignedVulnId(item, {
      enabled: true,
      uiSchemaVersion: 'v2.1',
      fullName: ['vulnerabilities'],
      doc: {},
      ...overrides,
    })

  it('adds a dl_vuln_id to a new vulnerability when on', () => {
    expect(add({})).toEqual({ dl_vuln_id: 'VULN-0001' })
  })

  it('leaves the item untouched when off', () => {
    expect(add({}, { enabled: false })).toEqual({})
  })

  it('leaves items of other arrays untouched', () => {
    for (const fullName of [
      ['document', 'notes'],
      ['vulnerabilities', 'notes'],
      ['product_tree', 'branches'],
    ]) {
      expect(add({}, { fullName })).toEqual({})
    }
  })

  it('does nothing for CSAF 2.0, which has no dl_vuln_id', () => {
    expect(add({}, { uiSchemaVersion: 'v2.0' })).toEqual({})
  })

  it('never overwrites an existing dl_vuln_id', () => {
    expect(add({ dl_vuln_id: 'VULN-MINE' })).toEqual({
      dl_vuln_id: 'VULN-MINE',
    })
  })

  it('does not mutate the given item', () => {
    const item = {}
    add(item)
    expect(item).toEqual({})
  })

  it('takes the existing vulnerabilities of the document into account', () => {
    expect(
      add({}, { doc: docWithVulnIds(['VULN-0001', 'VULN-0002']) }),
    ).toEqual({ dl_vuln_id: 'VULN-0003' })
  })
})

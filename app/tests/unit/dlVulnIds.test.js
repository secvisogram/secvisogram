import { describe, expect, it } from 'vitest'
import { collectDlVulnIds } from '../../lib/app/SecvisogramPage/View/FormEditor/shared/dlVulnIds.js'

describe('collectDlVulnIds()', () => {
  it('returns the dl_vuln_id of all vulnerabilities', () => {
    expect(
      collectDlVulnIds({
        vulnerabilities: [
          { dl_vuln_id: 'VULN-0001' },
          { dl_vuln_id: 'VULN-0002' },
        ],
      }),
    ).toEqual(['VULN-0001', 'VULN-0002'])
  })

  it('skips vulnerabilities without a usable dl_vuln_id', () => {
    expect(
      collectDlVulnIds({
        vulnerabilities: [
          { title: 'No ID' },
          { dl_vuln_id: '' },
          { dl_vuln_id: null },
          { dl_vuln_id: 42 },
          null,
          { dl_vuln_id: 'VULN-0001' },
        ],
      }),
    ).toEqual(['VULN-0001'])
  })

  it('lists an ID that several vulnerabilities share once', () => {
    expect(
      collectDlVulnIds({
        vulnerabilities: [
          { dl_vuln_id: 'VULN-0001' },
          { dl_vuln_id: 'VULN-0001' },
        ],
      }),
    ).toEqual(['VULN-0001'])
  })

  it('sorts in natural order', () => {
    expect(
      collectDlVulnIds({
        vulnerabilities: [
          { dl_vuln_id: 'VULN-10' },
          { dl_vuln_id: 'VULN-9' },
          { dl_vuln_id: 'VULN-CVE-2024-0001' },
          { dl_vuln_id: 'VULN-2' },
        ],
      }),
    ).toEqual(['VULN-2', 'VULN-9', 'VULN-10', 'VULN-CVE-2024-0001'])
  })

  it('returns no options without vulnerabilities', () => {
    expect(collectDlVulnIds({})).toEqual([])
    expect(collectDlVulnIds({ vulnerabilities: [] })).toEqual([])
    expect(collectDlVulnIds({ vulnerabilities: 'VULN-0001' })).toEqual([])
    expect(collectDlVulnIds(null)).toEqual([])
    expect(collectDlVulnIds(undefined)).toEqual([])
  })

  it('does not read the IDs an action refers to', () => {
    expect(
      collectDlVulnIds({
        document: {
          involvement: { actions: [{ dl_vuln_ids: ['VULN-0009'] }] },
        },
        vulnerabilities: [{ dl_vuln_id: 'VULN-0001' }],
      }),
    ).toEqual(['VULN-0001'])
  })
})

import { describe, expect, it } from 'vitest'
import {
  addActionUpdate,
  getVulnActionControl,
  nextActionId,
  selectActionUpdate,
} from '../../lib/app/SecvisogramPage/View/FormEditor/shared/vulnAction.js'

const ACTION_ID_PATTERN = /^[^\s\-_.](.*[^\s\-_.])?$/

/**
 * @param {unknown[]} vulnerabilities
 * @param {unknown} [actions]
 */
const docWith = (vulnerabilities, actions) => ({
  document: actions === undefined ? {} : { involvement: { actions } },
  vulnerabilities,
})

describe('getVulnActionControl()', () => {
  it('offers nothing for a vulnerability without dl_vuln_id', () => {
    expect(getVulnActionControl(docWith([{}]), 0)).toEqual({ type: 'NONE' })
    expect(getVulnActionControl(docWith([{ dl_vuln_id: '' }], []), 0)).toEqual({
      type: 'NONE',
    })
    expect(
      getVulnActionControl(
        docWith([{}], [{ action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] }]),
        0,
      ),
    ).toEqual({ type: 'NONE' })
  })

  it('offers "add action" if there is no involvement or no action', () => {
    const vulnerabilities = [{ dl_vuln_id: 'VULN-0001' }]
    expect(getVulnActionControl(docWith(vulnerabilities), 0)).toEqual({
      type: 'ADD_ACTION',
    })
    expect(getVulnActionControl(docWith(vulnerabilities, []), 0)).toEqual({
      type: 'ADD_ACTION',
    })
  })

  it('offers all identifiable actions if none of them names the ID', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0001' }],
      [
        {
          action_id: 'ACT-0001',
          category: 'assessment',
          dl_vuln_ids: ['VULN-0002'],
        },
        { action_id: 'ACT-0002' },
        { category: 'assessment' },
        {},
      ],
    )

    expect(getVulnActionControl(doc, 0)).toEqual({
      type: 'SELECT_ACTION',
      actions: [
        {
          index: 0,
          actionId: 'ACT-0001',
          category: 'assessment',
          appliesToAll: false,
        },
        { index: 1, actionId: 'ACT-0002', appliesToAll: true },
      ],
    })
  })

  it('does not hide the control because of an action that applies to all', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0001' }],
      [{ action_id: 'ACT-0001' }],
    )

    expect(getVulnActionControl(doc, 0).type).toBe('SELECT_ACTION')
  })

  it('offers nothing if an action names the ID, even among other actions', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0001' }],
      [
        { action_id: 'ACT-0001' },
        { action_id: 'ACT-0002', dl_vuln_ids: ['VULN-0002', 'VULN-0001'] },
      ],
    )

    expect(getVulnActionControl(doc, 0)).toEqual({ type: 'NONE' })
  })

  it('decides per vulnerability', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0001' }, { dl_vuln_id: 'VULN-0002' }, {}],
      [{ action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] }],
    )

    expect(getVulnActionControl(doc, 0).type).toBe('NONE')
    expect(getVulnActionControl(doc, 1).type).toBe('SELECT_ACTION')
    expect(getVulnActionControl(doc, 2).type).toBe('NONE')
  })

  it('offers "add action" if no action has an action_id', () => {
    const doc = docWith([{ dl_vuln_id: 'VULN-0001' }], [{}, { category: 'x' }])

    expect(getVulnActionControl(doc, 0)).toEqual({ type: 'ADD_ACTION' })
  })

  it('copes with documents without vulnerabilities or involvement', () => {
    for (const doc of [
      undefined,
      null,
      {},
      { vulnerabilities: 'x' },
      { vulnerabilities: [] },
      { document: null, vulnerabilities: [{ dl_vuln_id: 'VULN-0001' }] },
      docWith([{ dl_vuln_id: 'VULN-0001' }], 'not an array'),
      docWith([{ dl_vuln_id: 'VULN-0001' }], [null, 3, 'x']),
    ]) {
      expect(() => getVulnActionControl(doc, 0)).not.toThrow()
    }
    expect(getVulnActionControl({}, 0)).toEqual({ type: 'NONE' })
    expect(getVulnActionControl(docWith([], []), 3)).toEqual({ type: 'NONE' })
    expect(
      getVulnActionControl(
        docWith([{ dl_vuln_id: 'VULN-0001' }], [null, 3, 'x']),
        0,
      ),
    ).toEqual({ type: 'ADD_ACTION' })
  })
})

describe('nextActionId()', () => {
  it('starts with ACT-0001', () => {
    expect(nextActionId({})).toBe('ACT-0001')
    expect(nextActionId(undefined)).toBe('ACT-0001')
    expect(nextActionId(docWith([], []))).toBe('ACT-0001')
  })

  it('continues after the highest counter without filling gaps', () => {
    expect(
      nextActionId(
        docWith([], [{ action_id: 'ACT-0001' }, { action_id: 'ACT-0007' }]),
      ),
    ).toBe('ACT-0008')
  })

  it('counts referenced_action_ids as used', () => {
    expect(
      nextActionId(
        docWith(
          [],
          [{ action_id: 'ACT-0001', referenced_action_ids: ['ACT-0004'] }],
        ),
      ),
    ).toBe('ACT-0005')
  })

  it('ignores IDs that do not follow the scheme', () => {
    expect(
      nextActionId(
        docWith([], [{ action_id: 'Some ID' }, { action_id: 'ACT-x' }, {}]),
      ),
    ).toBe('ACT-0001')
  })

  it('does not hand out an ID that is in use, even beyond four digits', () => {
    const next = nextActionId(docWith([], [{ action_id: 'ACT-9999' }]))
    expect(next).toBe('ACT-10000')
    expect(next).toMatch(ACTION_ID_PATTERN)
  })
})

describe('addActionUpdate()', () => {
  it('creates involvement with exactly one action for the ID', () => {
    const doc = docWith([{ dl_vuln_id: 'VULN-0001' }])

    expect(addActionUpdate(doc, 0)).toEqual({
      instancePath: ['document', 'involvement', 'actions'],
      value: [{ action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] }],
    })
  })

  it('leaves all other fields of the action empty', () => {
    const update = addActionUpdate(
      docWith([{ dl_vuln_id: 'VULN-0001' }], []),
      0,
    )

    const [action] = /** @type {object[]} */ (update?.value ?? [])
    expect(Object.keys(action).sort()).toEqual(['action_id', 'dl_vuln_ids'])
  })

  it('does not change the document it is given', () => {
    const doc = docWith([{ dl_vuln_id: 'VULN-0001' }], [])
    const before = JSON.stringify(doc)

    addActionUpdate(doc, 0)

    expect(JSON.stringify(doc)).toBe(before)
  })

  it('uses a new action_id and keeps the other actions of the list', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0002' }],
      [{ action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] }],
    )

    expect(addActionUpdate(doc, 0)?.value).toEqual([
      { action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] },
      { action_id: 'ACT-0002', dl_vuln_ids: ['VULN-0002'] },
    ])
  })

  it('creates nothing for a vulnerability without dl_vuln_id', () => {
    expect(addActionUpdate(docWith([{}]), 0)).toBeNull()
    expect(addActionUpdate({}, 0)).toBeNull()
  })

  it('leads to a document where the control is gone', () => {
    const doc = docWith([{ dl_vuln_id: 'VULN-0001' }])
    const update =
      /** @type {NonNullable<ReturnType<typeof addActionUpdate>>} */ (
        addActionUpdate(doc, 0)
      )

    const updated = docWith([{ dl_vuln_id: 'VULN-0001' }], update.value)

    expect(getVulnActionControl(updated, 0)).toEqual({ type: 'NONE' })
  })
})

describe('selectActionUpdate()', () => {
  it('adds the ID to the dl_vuln_ids of the selected action only', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0002' }],
      [
        { action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] },
        { action_id: 'ACT-0002', dl_vuln_ids: ['VULN-0003'] },
      ],
    )

    expect(selectActionUpdate(doc, 0, 1)).toEqual({
      instancePath: ['document', 'involvement', 'actions', '1', 'dl_vuln_ids'],
      value: ['VULN-0003', 'VULN-0002'],
    })
  })

  it('keeps the entries of the selected action as they are', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0002' }],
      [{ action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001', ''] }],
    )

    expect(selectActionUpdate(doc, 0, 0)?.value).toEqual([
      'VULN-0001',
      '',
      'VULN-0002',
    ])
  })

  it('removes the ID from the vulnerability for an action that applies to all', () => {
    const doc = docWith(
      [{ title: 'first' }, { dl_vuln_id: 'VULN-0001', title: 'second' }],
      [{ action_id: 'ACT-0001' }],
    )

    expect(selectActionUpdate(doc, 1, 0)).toEqual({
      instancePath: ['vulnerabilities', '1'],
      value: { title: 'second' },
    })
  })

  it('treats an empty dl_vuln_ids list like a missing one', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0001' }],
      [{ action_id: 'ACT-0001', dl_vuln_ids: [] }],
    )

    expect(selectActionUpdate(doc, 0, 0)?.instancePath).toEqual([
      'vulnerabilities',
      '0',
    ])
  })

  it('does not change the document it is given', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0001' }],
      [
        { action_id: 'ACT-0001' },
        { action_id: 'ACT-0002', dl_vuln_ids: ['x'] },
      ],
    )
    const before = JSON.stringify(doc)

    selectActionUpdate(doc, 0, 0)
    selectActionUpdate(doc, 0, 1)

    expect(JSON.stringify(doc)).toBe(before)
  })

  it('changes nothing for an unknown action or a vulnerability without ID', () => {
    const doc = docWith([{ dl_vuln_id: 'VULN-0001' }, {}], [{ action_id: 'A' }])

    expect(selectActionUpdate(doc, 0, 5)).toBeNull()
    expect(selectActionUpdate(doc, 1, 0)).toBeNull()
    expect(selectActionUpdate({}, 0, 0)).toBeNull()
  })

  it('does not add an ID twice', () => {
    const doc = docWith(
      [{ dl_vuln_id: 'VULN-0001' }],
      [{ action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] }],
    )

    expect(selectActionUpdate(doc, 0, 0)).toBeNull()
  })
})

import { omit } from 'lodash/fp.js'

const ACTION_ID_PREFIX = 'ACT-'
const ACTION_ID_DIGITS = 4
// At most 15 digits, so that the counter stays a safe integer.
const COUNTER_PATTERN = /^ACT-(\d{1,15})$/

/**
 * @typedef {object} ActionOption
 * @property {number} index Position of the action in `$.document.involvement.actions`.
 * @property {string} actionId
 * @property {string} [category]
 * @property {boolean} appliesToAll The action has no `dl_vuln_ids`.
 */

/**
 * @typedef {{ type: 'NONE' }
 *   | { type: 'ADD_ACTION' }
 *   | { type: 'SELECT_ACTION'; actions: ActionOption[] }} VulnActionControl
 */

/**
 * @typedef {object} DocUpdate
 * @property {string[]} instancePath
 * @property {unknown} value
 */

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function stringEntries(value) {
  return Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'string' && entry !== '')
    : []
}

/**
 * @param {any} doc
 * @returns {any[]}
 */
function getActions(doc) {
  const actions = doc?.document?.involvement?.actions
  return Array.isArray(actions) ? actions : []
}

/**
 * @param {any} doc
 * @param {number} vulnerabilityIndex
 * @returns {string | undefined}
 */
function getDlVulnId(doc, vulnerabilityIndex) {
  const id = Array.isArray(doc?.vulnerabilities)
    ? doc.vulnerabilities[vulnerabilityIndex]?.dl_vuln_id
    : undefined
  return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * Decides which control the form editor offers next to the `dl_vuln_id` of a
 * vulnerability, derived from the document alone:
 *
 * - none, if the vulnerability has no `dl_vuln_id` or an action names
 *   the ID in its `dl_vuln_ids`. An action without `dl_vuln_ids` applies to all
 *   vulnerabilities, but does not hide the control.
 * - "add action", if there are no actions (or none that can be told apart),
 * - "select action" with all identifiable actions otherwise.
 *
 * @param {any} doc
 * @param {number} vulnerabilityIndex
 * @returns {VulnActionControl}
 */
export function getVulnActionControl(doc, vulnerabilityIndex) {
  const dlVulnId = getDlVulnId(doc, vulnerabilityIndex)
  if (!dlVulnId) return { type: 'NONE' }

  const actions = getActions(doc)
  if (
    actions.some((action) =>
      stringEntries(action?.dl_vuln_ids).includes(dlVulnId),
    )
  ) {
    return { type: 'NONE' }
  }

  /** @type {ActionOption[]} */
  const options = []
  actions.forEach((action, index) => {
    if (typeof action?.action_id !== 'string' || action.action_id === '') return
    options.push({
      index,
      actionId: action.action_id,
      ...(typeof action.category === 'string' && action.category !== ''
        ? { category: action.category }
        : {}),
      appliesToAll: stringEntries(action.dl_vuln_ids).length === 0,
    })
  })

  return options.length
    ? { type: 'SELECT_ACTION', actions: options }
    : { type: 'ADD_ACTION' }
}

/**
 * Returns the next free action ID (`ACT-0001`, `ACT-0002`, ...). The counter
 * continues after the highest one in use and does not fill gaps. IDs that
 * `referenced_action_ids` refer to count as used as well.
 *
 * @param {any} doc
 * @returns {string}
 */
export function nextActionId(doc) {
  const actions = getActions(doc)
  const used = new Set([
    ...actions.flatMap((action) => stringEntries([action?.action_id])),
    ...actions.flatMap((action) =>
      stringEntries(action?.referenced_action_ids),
    ),
  ])

  let counter = 0
  for (const id of used) {
    const match = COUNTER_PATTERN.exec(id)
    if (match) counter = Math.max(counter, Number(match[1]))
  }

  let id
  do {
    counter += 1
    id = ACTION_ID_PREFIX + String(counter).padStart(ACTION_ID_DIGITS, '0')
  } while (used.has(id))
  return id
}

/**
 * The document change for "Add new action": appends one action that names the
 * vulnerability's `dl_vuln_id`. `$.document.involvement` is created by the
 * update if it is missing. All other fields are left to the author.
 *
 * @param {any} doc
 * @param {number} vulnerabilityIndex
 * @returns {DocUpdate | null} `null` if the vulnerability has no `dl_vuln_id`.
 */
export function addActionUpdate(doc, vulnerabilityIndex) {
  const dlVulnId = getDlVulnId(doc, vulnerabilityIndex)
  if (!dlVulnId) return null
  return {
    instancePath: ['document', 'involvement', 'actions'],
    value: [
      ...getActions(doc),
      { action_id: nextActionId(doc), dl_vuln_ids: [dlVulnId] },
    ],
  }
}

/**
 * The document change for selecting an existing action:
 *
 * - an action that applies to all vulnerabilities already covers this one, so
 *   the `dl_vuln_id` is removed from the vulnerability and no action changes,
 * - otherwise the `dl_vuln_id` is appended to the `dl_vuln_ids` of that action
 *   only.
 *
 * @param {any} doc
 * @param {number} vulnerabilityIndex
 * @param {number} actionIndex Position in `$.document.involvement.actions`.
 * @returns {DocUpdate | null} `null` if there is nothing to change.
 */
export function selectActionUpdate(doc, vulnerabilityIndex, actionIndex) {
  const dlVulnId = getDlVulnId(doc, vulnerabilityIndex)
  const action = getActions(doc)[actionIndex]
  if (!dlVulnId || !action) return null

  const dlVulnIds = stringEntries(action.dl_vuln_ids)
  if (dlVulnIds.length === 0) {
    return {
      instancePath: ['vulnerabilities', String(vulnerabilityIndex)],
      value: omit(['dl_vuln_id'], doc.vulnerabilities[vulnerabilityIndex]),
    }
  }
  if (dlVulnIds.includes(dlVulnId)) return null
  return {
    instancePath: [
      'document',
      'involvement',
      'actions',
      String(actionIndex),
      'dl_vuln_ids',
    ],
    value: [...action.dl_vuln_ids, dlVulnId],
  }
}

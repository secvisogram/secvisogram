const VULN_ID_PREFIX = 'VULN-'
const VULN_ID_DIGITS = 4
// At most 15 digits, so that the counter stays a safe integer.
const COUNTER_PATTERN = /^VULN-(\d{1,15})$/

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function stringEntries(value) {
  return Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'string')
    : []
}

/**
 * Returns the next free document-local vulnerability ID (`VULN-0001`,
 * `VULN-0002`, ...). The counter continues after the highest one in use and
 * does not fill gaps. IDs that `$.document.involvement.actions[*].dl_vuln_ids`
 * refer to count as used as well, so that a new vulnerability never silently
 * becomes the target of an existing action.
 *
 * @param {any} doc
 * @returns {string}
 */
export function nextVulnId(doc) {
  const vulnerabilities = Array.isArray(doc?.vulnerabilities)
    ? doc.vulnerabilities
    : []
  const actions = Array.isArray(doc?.document?.involvement?.actions)
    ? doc.document.involvement.actions
    : []

  const used = new Set([
    ...vulnerabilities.flatMap((/** @type {any} */ vulnerability) =>
      stringEntries([vulnerability?.dl_vuln_id]),
    ),
    ...actions.flatMap((/** @type {any} */ action) =>
      stringEntries(action?.dl_vuln_ids),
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
    id = VULN_ID_PREFIX + String(counter).padStart(VULN_ID_DIGITS, '0')
  } while (used.has(id))
  return id
}

/**
 * Fills `dl_vuln_id` of a newly added vulnerability if the option is on. Never
 * overwrites an existing value. Items of any other array are returned as they
 * are, as are all items of CSAF 2.0 documents, which have no `dl_vuln_id`.
 *
 * @template {Record<string, any>} T
 * @param {T} item The new array item.
 * @param {object} context
 * @param {boolean} context.enabled
 * @param {string} context.uiSchemaVersion
 * @param {ReadonlyArray<string>} context.fullName Full name of the array property.
 * @param {unknown} context.doc The document the item is added to.
 * @returns {T | (T & { dl_vuln_id: string })}
 */
export function withAutoAssignedVulnId(
  item,
  { enabled, uiSchemaVersion, fullName, doc },
) {
  if (
    !enabled ||
    uiSchemaVersion !== 'v2.1' ||
    fullName.length !== 1 ||
    fullName[0] !== 'vulnerabilities' ||
    item.dl_vuln_id
  ) {
    return item
  }
  return { ...item, dl_vuln_id: nextVulnId(doc) }
}

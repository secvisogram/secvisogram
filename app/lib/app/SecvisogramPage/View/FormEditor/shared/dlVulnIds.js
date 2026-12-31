/**
 * Collects the `dl_vuln_id` values of all vulnerabilities of the document as
 * options for fields that refer to them: non-empty, unique and sorted in
 * natural order, so that `VULN-2` comes before `VULN-10`.
 *
 * @param {any} doc
 * @returns {string[]}
 */
export function collectDlVulnIds(doc) {
  const vulnerabilities = Array.isArray(doc?.vulnerabilities)
    ? doc.vulnerabilities
    : []
  const ids = vulnerabilities.flatMap((/** @type {any} */ vulnerability) =>
    typeof vulnerability?.dl_vuln_id === 'string' &&
    vulnerability.dl_vuln_id !== ''
      ? [/** @type {string} */ (vulnerability.dl_vuln_id)]
      : [],
  )
  return [...new Set(ids)].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  )
}

import React from 'react'

/**
 * @typedef {object} EditorModeContext
 * @property {boolean} embedded Whether the editor is embedded in a host page
 *   that owns the document lifecycle.
 * @property {boolean} autoAssignVulnId Whether a `dl_vuln_id` is assigned to
 *   each vulnerability that is added.
 */

export default React.createContext(
  /** @type {EditorModeContext} */ ({
    embedded: false,
    autoAssignVulnId: false,
  }),
)

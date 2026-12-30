import { t } from 'i18next'
import React from 'react'
import DocumentEditorContext from '../../../../../shared/DocumentEditorContext.js'
import {
  addActionUpdate,
  getVulnActionControl,
  selectActionUpdate,
} from '../../../../shared/vulnAction.js'
import TextAttribute from '../TextAttribute.js'

/** @typedef {React.ComponentProps<typeof TextAttribute>} TextAttributeProps */

/**
 * The text field of `$.vulnerabilities[].dl_vuln_id`. If no action refers to
 * the ID yet, it offers to add a new action or to select an existing one.
 *
 * @param {TextAttributeProps} props
 */
export default function DlVulnIdAttribute({ disabled, ...props }) {
  const { doc, updateDoc } = React.useContext(DocumentEditorContext)
  const vulnerabilityIndex = Number(props.instancePath[1])
  const control = getVulnActionControl(doc, vulnerabilityIndex)
  const testIdPrefix = props.instancePath.join('-')

  /** @param {import('../../../../shared/vulnAction.js').DocUpdate | null} update */
  const applyUpdate = (update) => {
    if (update) updateDoc(update.instancePath, update.value)
  }

  return (
    <TextAttribute {...props} disabled={disabled}>
      {disabled || control.type === 'NONE' ? null : (
        <div className="mt-2 max-w-md">
          {control.type === 'ADD_ACTION' ? (
            <button
              type="button"
              className="border border-gray-400 py-1 px-2 bg-gray-50 hover:bg-gray-200 rounded"
              data-testid={`${testIdPrefix}-addActionButton`}
              onClick={() =>
                applyUpdate(addActionUpdate(doc, vulnerabilityIndex))
              }
            >
              {t('vulnAction.addAction')}
            </button>
          ) : (
            <select
              className="border border-gray-400 py-1 px-2 w-full rounded bg-white"
              aria-label={t('vulnAction.selectAction')}
              data-testid={`${testIdPrefix}-selectAction`}
              value=""
              onChange={(e) =>
                applyUpdate(
                  selectActionUpdate(
                    doc,
                    vulnerabilityIndex,
                    Number(e.target.value),
                  ),
                )
              }
            >
              <option value="" disabled>
                {t('vulnAction.selectAction')}
              </option>
              {control.actions.map((action) => (
                <option key={action.index} value={action.index}>
                  {action.actionId}
                  {action.category ? ` (${action.category})` : ''}
                  {action.appliesToAll
                    ? ` - ${t('vulnAction.appliesToAll')}`
                    : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </TextAttribute>
  )
}

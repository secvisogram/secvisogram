import { Autocomplete, TextField } from '@mui/material'
import { t } from 'i18next'
import React from 'react'
import DocumentEditorContext from '../../../../../shared/DocumentEditorContext.js'
import { collectDlVulnIds } from '../../../../shared/dlVulnIds.js'
import Attribute from '../shared/Attribute.js'

/**
 * Combobox for a reference to a vulnerability of the same document. Offers the
 * `dl_vuln_id` values of all vulnerabilities. Any other text can still be
 * entered. Like a plain text field, it writes every change to the document
 * right away, so the validation reacts while typing.
 *
 * @param {{
 *  label: string
 *  description: string
 *  instancePath: string[]
 *  value: unknown
 *  property: import('../../../../shared/types').Property
 *  disabled: boolean
 * }} props
 */
export default function DlVulnIdsItemAttribute({ value, ...props }) {
  const { doc, updateDoc } = React.useContext(DocumentEditorContext)
  const options = React.useMemo(() => collectDlVulnIds(doc), [doc])
  const text = typeof value === 'string' ? value : ''

  return (
    <Attribute {...props}>
      <div className="max-w-md flex">
        <div className="w-full">
          <Autocomplete
            className="autocomplete"
            freeSolo
            disableClearable
            forcePopupIcon={false}
            disabled={props.disabled}
            options={options}
            value={text}
            inputValue={text}
            onInputChange={(_event, newText) => {
              if (newText !== text) updateDoc(props.instancePath, newText)
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label=""
                size="small"
                helperText={
                  options.length === 0 ? t('dlVulnIdsCombobox.noOptions') : ''
                }
                slotProps={{
                  ...params.slotProps,
                  htmlInput: {
                    ...params.slotProps.htmlInput,
                    pattern: props.property.pattern,
                    minLength: props.property.minLength,
                  },
                }}
              />
            )}
          />
        </div>
      </div>
    </Attribute>
  )
}

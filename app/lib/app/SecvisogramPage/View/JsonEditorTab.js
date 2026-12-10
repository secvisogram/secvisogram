import { uiSchemas } from '#lib/uiSchemas.js'
import { faWindowClose } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import * as jsonMap from 'json-source-map'
import React, { useCallback, useEffect } from 'react'
import MonacoEditor from 'react-monaco-editor'
import sortObjectKeys from '../../shared/sortObjectKeys.js'
import SelectedPathContext from './shared/context/SelectedPathContext.js'
import SideBarContext from './shared/context/SideBarContext.js'
import useDebounce from './shared/useDebounce.js'

/**
 * @param {object} props
 * @param {import('../shared/types').FormValues} props.originalValues
 * @param {import('../shared/types').FormValues} props.formValues
 * @param {import('../shared/types').TypedValidationError[]} props.validationErrors
 * @param {React.MutableRefObject<HTMLButtonElement | null>} props.sortButtonRef
 * @param {import('#lib/uiSchemas.js').UiSchemaVersion} props.uiSchemaVersion
 * @param {(doc: {} | null) => void} props.onChange
 * @param {() => void} props.onLockTab
 * @param {() => void} props.onUnlockTab
 */
export default function JsonEditorTab({
  originalValues,
  formValues,
  validationErrors: errors,
  sortButtonRef,
  uiSchemaVersion,
  onChange,
  onLockTab,
  onUnlockTab,
}) {
  const { doc } = formValues
  const sideBarData = React.useContext(SideBarContext)
  const uiSchema = uiSchemas[uiSchemaVersion]

  const [editor, setEditor] = React.useState(
    /** @type {import('monaco-editor').editor.IStandaloneCodeEditor | null} */ (
      null
    ),
  )
  const [monaco, setMonaco] = React.useState(
    /** @type {typeof import('react-monaco-editor').monaco | null} */ (null),
  )

  const stringifiedDoc = React.useMemo(
    () => JSON.stringify(doc, null, 2),
    [doc],
  )

  const initialMountRef = React.useRef(true)

  React.useEffect(() => {
    const saveButton = sortButtonRef.current
    if (!saveButton) return

    saveButton.addEventListener('click', clickHandler)

    function clickHandler() {
      editor
        ?.getModel()
        ?.setValue(
          JSON.stringify(
            sortObjectKeys(
              new Intl.Collator(),
              JSON.parse(editor.getModel()?.getValue() ?? '{}'),
            ),
            null,
            2,
          ),
        )
    }

    return () => {
      saveButton.removeEventListener('click', clickHandler)
    }
  }, [sortButtonRef, editor])

  /**
   * Updates the editor value if the document was changed outside (e.g. created from template)
   */
  React.useEffect(() => {
    if (!initialMountRef.current && editor) {
      editor.getModel()?.setValue(JSON.stringify(originalValues.doc, null, 2))
    }
  }, [originalValues.doc, editor])

  const [value, setValue] = React.useState(() => JSON.stringify(doc, null, 2))
  React.useEffect(() => {
    if (initialMountRef.current && editor) {
      initialMountRef.current = false
      editor.getModel()?.setValue(value)
    }
  }, [value, editor])

  const [showErrors, setShowErrors] = React.useState(false)
  const debouncedValue = useDebounce(value)

  // Hides the errors panel once there is nothing left to show.
  const [prevErrorsLength, setPrevErrorsLength] = React.useState(errors.length)
  if (errors.length !== prevErrorsLength) {
    setPrevErrorsLength(errors.length)
    if (errors.length === 0) {
      setShowErrors(false)
    }
  }

  /**
   * Parses the (debounced) editor input. Kept as a memoized derivation of
   * `debouncedValue` instead of state, since it never needs to diverge from
   * it.
   */
  const parsedValue = React.useMemo(() => {
    try {
      return {
        result: /** @type {{} | null} */ (JSON.parse(debouncedValue)),
        error: /** @type {any} */ (null),
      }
    } catch (/** @type {any} */ e) {
      return { result: /** @type {{} | null} */ (null), error: e }
    }
  }, [debouncedValue])
  const parseError = parsedValue.error

  /**
   * Locks the tab navigation if there are any parse errors.
   */
  React.useEffect(() => {
    if (parseError) onLockTab()
    else onUnlockTab()
  }, [parseError, onLockTab, onUnlockTab])

  // Read via ref so that external document changes don't re-run the effect
  // below with a stale debounced value and overwrite the new document.
  const stringifiedDocRef = React.useRef(stringifiedDoc)
  React.useEffect(() => {
    stringifiedDocRef.current = stringifiedDoc
  }, [stringifiedDoc])

  /**
   * Replaces the document with the parsed editor input. Input identical to the
   * current document is skipped, so that e.g. reloading the saved document does
   * not mark it as modified.
   */
  React.useEffect(() => {
    if (!parsedValue.error && debouncedValue !== stringifiedDocRef.current) {
      onChange(parsedValue.result)
    }
  }, [parsedValue, debouncedValue, onChange])

  React.useEffect(() => {
    if (monaco && editor && debouncedValue) {
      /** @type {jsonMap.ParseResult} */
      let result
      try {
        result = jsonMap.parse(debouncedValue)
      } catch (_e) {
        return
      }

      const errorList = errors
        .map((error) => ({
          error,
          positionData: result.pointers[error.instancePath],
        }))
        .filter((e) => e.positionData)
        .map(({ error, positionData }) => ({
          startLineNumber: positionData.value.line + 1,
          startColumn: positionData.value.column + 1,
          endLineNumber: positionData.valueEnd.line + 1,
          endColumn: positionData.valueEnd.column + 1,
          message: error.message,
          severity:
            error.type === 'error'
              ? monaco.MarkerSeverity.Error
              : error.type === 'warning'
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
        }))

      const model = editor.getModel()
      if (model) {
        monaco.editor.setModelMarkers(model, 'setMarkers', errorList)
      }
    }
  }, [errors, monaco, editor, debouncedValue])

  const setCursor = React.useCallback(
    (/** @type {string} */ jsonPath) => {
      if (editor) {
        let result
        try {
          result = jsonMap.parse(editor.getModel()?.getValue() || '')
        } catch (_e) {
          return
        }

        let positionData = result.pointers[jsonPath]
        if (positionData) {
          editor.setPosition({
            lineNumber: positionData.value.line + 1,
            column: positionData.value.column + 2,
          })
          editor.revealLine(positionData.value.line + 1)
          editor.focus()
        }
      }
    },
    [editor],
  )

  const { selectedPath } = React.useContext(SelectedPathContext)

  React.useEffect(
    () => setCursor('/' + selectedPath.join('/')),
    [setCursor, selectedPath],
  )

  const updateEditorSettings = useCallback(() => {
    // The csaf 2.1 schema includes an id that ends in `?strict` which is
    // different than the value accept for the `$schema` document property.
    // Therefore we remove this search param here.
    const url = new URL(uiSchema.jsonSchema.$id)
    url.search = ''

    monaco?.languages.json.jsonDefaults.setDiagnosticsOptions({
      validate: true,
      schemas: [
        {
          uri: url.href,
          fileMatch: ['*'],
          schema: uiSchema.jsonSchema,
        },
        ...uiSchema.subJsonSchemas.map((schema) => ({
          uri: schema.ref,
          fileMatch: ['*'],
          schema: schema.content,
        })),
      ],
    })
  }, [monaco, uiSchema])

  const editorDidMount = (
    /** @type {any } */ editor,
    /** @type {any} */ monaco,
  ) => {
    editor.addAction({
      id: 'set-sidebar-context',
      label: 'Set Sidebar Context',
      precondition: null,
      keybindingContext: null,
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1.5,
      run: function (/** @type {any} */ ed) {
        const currentCursorPosition = ed.getPosition()
        let docMap
        try {
          docMap = jsonMap.parse(ed.getModel().getValue())
        } catch (_e) {
          return
        }

        const relevantPath = Object.entries(docMap.pointers).find((entry) => {
          return (
            currentCursorPosition.lineNumber - 1 === entry[1].key?.line &&
            currentCursorPosition.column - 1 >= entry[1].key.column &&
            currentCursorPosition.column - 1 <= entry[1].keyEnd.column
          )
        })

        if (!relevantPath) return

        const pathSegments = relevantPath[0].split('/')
        const pathSegmentsWithoutIndex = pathSegments
          .filter((partOfPath) => Number.isNaN(Number.parseInt(partOfPath)))
          .filter((partOfPath) => Boolean(partOfPath)) // remove empty strings

        sideBarData.setSideBarSelectedPath(pathSegmentsWithoutIndex)
        sideBarData.setSideBarIsOpen(true)
      },
    })

    /** @type {any} */
    const win = window
    if (win.Cypress) {
      win.MONACO_EDITOR = editor
    }
    setEditor(editor)
    setMonaco(monaco)

    updateEditorSettings()
  }

  useEffect(() => {
    updateEditorSettings()
  }, [updateEditorSettings])

  const onChangeMonaco = (/** @type {any} */ newValue) => {
    setValue(newValue)
  }

  /** @type {import ("react-monaco-editor").monaco.editor.IStandaloneEditorConstructionOptions} */
  const options = {
    selectOnLineNumbers: true,
    automaticLayout: true,
    fixedOverflowWidgets: true,
  }
  return (
    <>
      <div className="json-editor flex h-full bg-white">
        <div className=" w-full">
          <div className={'relative ' + (showErrors ? 'h-4/5' : 'h-full')}>
            <MonacoEditor
              width="100%"
              height="100%"
              language="json"
              theme="vs-white"
              options={options}
              defaultValue={stringifiedDoc}
              onChange={onChangeMonaco}
              editorDidMount={editorDidMount}
            />
          </div>
          <div
            className={
              'overflow-auto p-3 border border-red-600 bg-red-200 ' +
              (showErrors ? 'h-1/5' : 'hidden')
            }
          >
            <div className="flex justify-between items-start h-full">
              <div className="pr-4">
                <h2 className="text-xl font-bold">
                  Validation <br /> Errors:
                </h2>
              </div>
              <div className="mx-2 grow overflow-auto h-full">
                {errors.map((error) => (
                  <div key={`${error.instancePath}-${error.message}`}>
                    <a
                      href={'#' + error.instancePath}
                      className={`validation_error${
                        error.type === 'warning'
                          ? ' validation_error-warning text-yellow-600'
                          : error.type === 'error'
                            ? ' validation_error-error'
                            : error.type === 'info'
                              ? ' validation_error-info text-blue-500'
                              : ''
                      } underline`}
                      onClick={() => {
                        setCursor(error.instancePath)
                      }}
                    >
                      <b>{error.instancePath}</b>:{' '}
                      <span className="validation_error-message">
                        {error.message}
                      </span>
                    </a>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="text-xl text-red-400"
                onClick={() => setShowErrors(false)}
              >
                <FontAwesomeIcon className="mr-1" icon={faWindowClose} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

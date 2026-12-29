import { coreRecord } from '#lib/core.js'
import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import createFileName from '../shared/createFileName.js'
import DocumentsTab from './SecvisogramPage/DocumentsTab.js'
import { loadAdvisory } from './SecvisogramPage/service.js'
import View from './SecvisogramPage/View.js'
import { backend, validationService } from './shared/api.js'
import ApiRequest from './shared/ApiRequest.js'
import AppErrorContext from './shared/context/AppErrorContext.js'
import EditorModeContext from './shared/context/EditorModeContext.js'
import HistoryContext from './shared/context/HistoryContext.js'
import downloadFile from './shared/download.js'
import sitemap from './shared/sitemap.js'
import sortObjectKeys from './shared/sortObjectKeys.js'

/**
 * Holds the application-state and provides memoized callbacks for the view
 * to communicate with the core.
 *
 * @param {object} props
 * @param {import('#lib/editorHost.js').EditorHost} [props.host] Set if the
 *   editor is embedded in another page.
 * @param {{ doc: {} } | null} [props.documentRequest] A document the
 *   embedding page asks to load. Every request object loads its document,
 *   even if it carries the same document as a previous one.
 * @param {boolean} [props.autoAssignVulnId] Assign a `dl_vuln_id` to each
 *   vulnerability that is added.
 */
const SecvisogramPage = ({
  host,
  documentRequest = null,
  autoAssignVulnId = false,
}) => {
  const { pushState, location } = React.useContext(HistoryContext)
  const { t } = useTranslation()
  const searchParams = new URL(location.href).searchParams
  const [
    {
      isLoading,
      isTabLocked,
      errors,
      alert,
      stripResult,
      uiSchemaVersion,
      pendingBeta21Doc,
    },
    setState,
  ] = React.useState({
    isLoading: false,
    alert:
      /**
       * @type {{
       *   confirmLabel: string
       *   cancelLabel: string
       *   label: string
       *   description: string
       *   onConfirm(): void
       *   onCancel(): void
       * } | null}
       */ (null),
    errors:
      /** @type {import('#lib/core/typedValidationError.js').TypedValidationError[]} */ ([]),
    stripResult:
      /**
       * @type {{
       *    strippedPaths: Array<{ instancePath: string; message: string; error: boolean }>
       *    doc: {}
       * } | null}
       */ (null),
    activeTab: /** @type {React.ComponentProps<typeof View>['activeTab']} */ (
      'EDITOR'
    ),
    isTabLocked: false,
    /** @type {import('../uiSchemas.js').UiSchemaVersion} */
    uiSchemaVersion: 'v2.0',
    /** @type {{ document?: { csaf_version?: string } } | null} */
    pendingBeta21Doc: null,
  })
  const core = coreRecord[uiSchemaVersion]
  // Every loaded document gets its own `data` object, so that loading the
  // same document again still resets the editor.
  const [data, setData] = React.useState(() => ({ doc: core.newDocMin() }))

  const { handleError } = React.useContext(AppErrorContext)

  /**
   * Loads a document that was parsed from a file or supplied by the embedding
   * page.
   *
   * @param {any} parsedDoc
   */
  function loadDocument(parsedDoc) {
    const detectedVersion = parsedDoc?.document?.csaf_version

    if (detectedVersion === '2.1' && uiSchemaVersion !== 'v2.1') {
      // When opening a csaf document we first check the version.
      // Since the csaf 2.1 functionality is still beta we warn the
      // user before opening a document with that version ...

      setState((state) => ({
        ...state,
        isLoading: false,
        pendingBeta21Doc: parsedDoc,
      }))
    } else {
      // ... otherwise we just proceed loading the document

      setState((state) => ({
        ...state,
        isLoading: false,
      }))
      setData({ doc: parsedDoc })
    }
  }

  const [prevDocumentRequest, setPrevDocumentRequest] = React.useState(
    /** @type {typeof documentRequest} */ (null),
  )
  if (documentRequest !== prevDocumentRequest) {
    setPrevDocumentRequest(documentRequest)
    if (documentRequest) loadDocument(documentRequest.doc)
  }

  const alertSaveInvalidTranslationStrings = useMemo(() => {
    return {
      label: t('alert.saveInvalidTitle'),
      description: t('alert.saveInvalidDescription'),
      cancelLabel: t('alert.saveInvalidCancel'),
      confirmLabel: t('alert.saveInvalidConfirm'),
    }
  }, [t])

  const editorMode = React.useMemo(
    () => ({ embedded: !!host, autoAssignVulnId }),
    [host, autoAssignVulnId],
  )

  return (
    <EditorModeContext.Provider value={editorMode}>
      <View
        uiSchemaVersion={uiSchemaVersion}
        activeTab={
          searchParams.get('tab') === 'DOCUMENTS'
            ? 'DOCUMENTS'
            : searchParams.get('tab') === 'EDITOR'
              ? 'EDITOR'
              : searchParams.get('tab') === 'SOURCE'
                ? 'SOURCE'
                : searchParams.get('tab') === 'PREVIEW'
                  ? 'PREVIEW'
                  : searchParams.get('tab') === 'CSAF-JSON'
                    ? 'CSAF-JSON'
                    : 'EDITOR'
        }
        isTabLocked={isTabLocked}
        isLoading={isLoading}
        errors={errors}
        stripResult={stripResult}
        data={data}
        host={host}
        alert={alert}
        DocumentsTab={DocumentsTab}
        generatorEngineData={core.getGeneratorEngineData()}
        onLoadAdvisory={loadAdvisory}
        onUpdateAdvisory={({
          advisoryId,
          csaf,
          revision,
          summary,
          legacyVersion,
        }) => {
          return backend.updateAdvisory({
            advisoryId,
            csaf,
            revision,
            summary,
            legacyVersion,
          })
        }}
        onLockTab={React.useCallback(() => {
          setState((state) => ({ ...state, isTabLocked: true }))
        }, [setState])}
        onUnlockTab={React.useCallback(() => {
          setState((state) => ({ ...state, isTabLocked: false }))
        }, [setState])}
        onDownload={(doc) => {
          core
            .validate({ document: doc })
            .then(({ isValid }) => {
              const fileName = createFileName(doc, isValid, 'json')
              if (!isValid) {
                setState((state) => ({
                  ...state,
                  alert: {
                    ...alertSaveInvalidTranslationStrings,
                    onConfirm() {
                      downloadFile(JSON.stringify(doc, null, 2), fileName)
                      setState({ ...state, alert: null })
                    },
                    onCancel() {
                      setState({ ...state, alert: null })
                    },
                  },
                }))
              } else {
                downloadFile(JSON.stringify(doc, null, 2), fileName)
              }
            })
            .catch(handleError)
        }}
        onOpen={(file) => {
          setState((state) => ({ ...state, isLoading: true }))
          return new Promise((resolve, reject) => {
            const fileReader = new FileReader()
            fileReader.onerror = reject
            fileReader.onload = (e) => {
              try {
                if (
                  e.target &&
                  e.target.result &&
                  typeof e.target.result !== 'string'
                ) {
                  const arrayBuffer = e.target.result
                  // 'fatal: true' forces the decoder, to throw error if invalid UTF-8 is detected
                  const decoder = new TextDecoder('utf-8', { fatal: true })
                  const jsonString = decoder.decode(new Uint8Array(arrayBuffer))
                  // Remove possible Byte Order Mark (BOM) and parse text
                  const cleanText = jsonString.replace(/^\uFEFF/, '')
                  const parsedDoc = JSON.parse(cleanText)

                  loadDocument(parsedDoc)
                  resolve(parsedDoc)
                } else {
                  reject(new Error('Failed to read file'))
                }
              } catch (err) {
                if (err instanceof TypeError) {
                  reject(new Error('Invalid UTF-8 encoding'))
                }
                reject(err)
              }
            }
            fileReader.readAsArrayBuffer(file)
          }).catch((err) => {
            setState((state) => ({ ...state, isLoading: false }))
            handleError(err)
          })
        }}
        onChangeTab={(tab, document) => {
          if (isTabLocked) return
          setState((state) => ({ ...state, isLoading: true }))
          core
            .validate({ document })
            .then((result) => {
              setState((state) => ({
                ...state,
                isLoading: false,
                errors: result.errors,
              }))
              pushState(sitemap.home.href([['tab', tab]]))
            })
            .catch(handleError)
        }}
        onValidate={React.useCallback(
          (doc) => {
            return core
              .validate({ document: doc })
              .then((result) => {
                setState((state) => ({
                  ...state,
                  errors: result.errors,
                }))
                return result
              })
              .catch(handleError)
          },
          [handleError, core, setState],
        )}
        onCollectProductIds={React.useCallback(
          async (document) => {
            try {
              const ids = await core.collectProductIds({ document })
              return ids
            } catch (/** @type {any} */ error) {
              return handleError(error)
            }
          },
          [handleError, core],
        )}
        onCollectGroupIds={React.useCallback(
          async (document) => {
            try {
              const ids = await core.collectGroupIds({ document })
              return ids
            } catch (/** @type {any} */ error) {
              return handleError(error)
            }
          },
          [handleError, core],
        )}
        onGetDocMin={async () => {
          const newDocMin = await core.newDocMin()
          return /** @type {{}} */ (
            sortObjectKeys(new Intl.Collator(), newDocMin)
          )
        }}
        onGetDocMax={async () => {
          const newDocMax = await core.newDocMax()
          return /** @type {{}} */ (
            sortObjectKeys(new Intl.Collator(), newDocMax)
          )
        }}
        onCreateAdvisory={({ csaf, summary, legacyVersion }) => {
          return backend.createAdvisory({ csaf, summary, legacyVersion })
        }}
        onStrip={React.useCallback(
          (document) => {
            core
              .strip({ document })
              .then(({ document: doc, strippedPaths }) => {
                setState((state) => ({
                  ...state,
                  stripResult: {
                    strippedPaths,
                    doc,
                  },
                }))
              })
              .catch(handleError)
          },
          [handleError, core, setState],
        )}
        onExportCSAF={React.useCallback(
          (document) => {
            core
              .validate({ document: document })
              .then(({ isValid }) => {
                const fileName = createFileName(document, isValid, 'json')
                if (!isValid) {
                  setState((state) => ({
                    ...state,
                    alert: {
                      ...alertSaveInvalidTranslationStrings,
                      onConfirm() {
                        core
                          .strip({ document })
                          .then(({ document: doc }) => {
                            setState({ ...state, alert: null })
                            downloadFile(JSON.stringify(doc, null, 2), fileName)
                          })
                          .catch(handleError)
                      },
                      onCancel() {
                        setState({ ...state, alert: null })
                      },
                    },
                  }))
                } else {
                  core
                    .strip({ document })
                    .then(({ document: doc }) => {
                      downloadFile(JSON.stringify(doc, null, 2), fileName)
                    })
                    .catch(handleError)
                }
              })
              .catch(handleError)
          },
          [handleError, alertSaveInvalidTranslationStrings, core, setState],
        )}
        onExportHTML={React.useCallback(
          (html, doc) => {
            core.validate({ document: doc }).then(({ isValid }) => {
              const fileName = createFileName(doc, isValid, 'html')
              if (!isValid) {
                setState((state) => ({
                  ...state,
                  alert: {
                    ...alertSaveInvalidTranslationStrings,
                    onConfirm() {
                      downloadFile(html, fileName, 'text/html')
                      setState({ ...state, alert: null })
                    },
                    onCancel() {
                      setState({ ...state, alert: null })
                    },
                  },
                }))
              } else {
                downloadFile(html, fileName, 'text/html')
              }
            })
          },
          [alertSaveInvalidTranslationStrings, core, setState],
        )}
        onServiceValidate={({ validatorUrl, csaf }) => {
          return validationService
            .validateCSAF(validatorUrl, { csaf })
            .catch((error) => {
              throw {
                message:
                  t('error.errorReachingValidationServiceWithCode') +
                  error.status,
              }
            })
        }}
        onGetTemplates={() => {
          return new ApiRequest(new Request('/api/v1/advisories/templates'))
            .setContentType('application/json')
            .send()
            .then((res) => res.json())
        }}
        onGetTemplateContent={({ templateId }) => {
          return new ApiRequest(
            new Request(`/api/v1/advisories/templates/${templateId}`),
          )
            .setContentType('application/json')
            .send()
            .then((templateContentRes) => templateContentRes.json())
        }}
        onGetBackendInfo={backend.getAboutInfo}
        onSetUiVersion={(uiSchemaVersion) => {
          setState((state) => ({ ...state, uiSchemaVersion }))
        }}
        pendingBeta21Doc={pendingBeta21Doc}
        onConfirmBeta21Open={React.useCallback(() => {
          if (!pendingBeta21Doc) return

          // If the user accepts opening a csaf 2.1 document despite being beta we
          // switch to the new mode and load the document from the
          // `pendingBeta21Doc` state.
          setState((state) => ({
            ...state,
            uiSchemaVersion: 'v2.1',
            pendingBeta21Doc: null,
          }))
          setData({ doc: pendingBeta21Doc })
        }, [pendingBeta21Doc, setState, setData])}
        onCancelBeta21Open={React.useCallback(() => {
          setState((state) => ({ ...state, pendingBeta21Doc: null }))
        }, [setState])}
      />
    </EditorModeContext.Provider>
  )
}

export default SecvisogramPage

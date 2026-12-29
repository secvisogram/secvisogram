import type { Download, Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import translation from '../../locales/en/translation.json' with { type: 'json' }
import { editorPackageOutput, serveEditor } from './helpers/serveEditor.js'

const basePath = '/editor'

const backendPath = /(\.well-known\/appspecific|(^|\/)api\/|(^|\/)oauth2\/)/

type EditorEvent = { type: 'csaf-change' | 'csaf-validate'; detail: any }

function csafDocument(version: '2.0' | '2.1', title: string) {
  return {
    document: { category: 'csaf_base', csaf_version: version, title },
  }
}

/**
 * Serves the editor package and opens a host page with a
 * `<secvisogram-editor>` element. Everything the page requests outside of the
 * editor's asset tree, and everything that looks like a backend request
 * (`.well-known/appspecific`, `api/`, `oauth2/`) below any base path, is
 * recorded in `externalRequests`.
 */
async function openEditor(page: Page, { search = '' } = {}) {
  const externalRequests: string[] = []
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (
      url.protocol.startsWith('http') &&
      (!url.pathname.startsWith(`${basePath}/`) ||
        backendPath.test(url.pathname))
    ) {
      externalRequests.push(`${request.method()} ${url.href}`)
    }
  })

  await serveEditor(page, {
    outputDirectory: editorPackageOutput,
    basePath,
  })
  await page.goto(`${basePath}/index.html${search}`)

  const editor = page.locator('secvisogram-editor')
  await expect(editor.getByText(translation.menu.formEditor)).toBeVisible()
  await editor.evaluate((element) => {
    const events: EditorEvent[] = []
    ;(window as any).__editorEvents = events
    for (const type of ['csaf-change', 'csaf-validate'] as const) {
      element.addEventListener(type, (event) => {
        const detail = JSON.parse(JSON.stringify((event as CustomEvent).detail))
        events.push({ type, detail })
      })
    }
  })

  return { editor, externalRequests, pageErrors }
}

const eventsOf = (page: Page, type: EditorEvent['type']) =>
  page.evaluate(
    (type) =>
      ((window as any).__editorEvents as EditorEvent[]).filter(
        (event) => event.type === type,
      ),
    type,
  )

/**
 * Records every keydown on the host page. The listener is a capturing one on
 * `window`, so that it sees the event even if the editor stops its
 * propagation, and `defaultPrevented` is only read once the event has been
 * fully dispatched.
 */
async function recordKeydowns(page: Page) {
  await page.evaluate(() => {
    const events: KeyboardEvent[] = []
    ;(window as any).__keydownEvents = events
    window.addEventListener('keydown', (event) => events.push(event), true)
  })
}

const keydownCount = (page: Page) =>
  page.evaluate(() => (window as any).__keydownEvents.length as number)

const lastKeydownWasPrevented = (page: Page) =>
  page.evaluate(() => {
    const event = (window as any).__keydownEvents.at(-1) as
      KeyboardEvent | undefined
    return event?.defaultPrevented
  })

/** Presses `combination` and reports whether its keydown was prevented. */
async function isDefaultPrevented(page: Page, combination: string) {
  const before = await keydownCount(page)
  await page.keyboard.press(combination)
  expect(await keydownCount(page), `${combination} keydown`).toBeGreaterThan(
    before,
  )
  // The last keydown of a combination is its non-modifier key.
  return (await lastKeydownWasPrevented(page)) === true
}

/** Every default key binding, written the way Playwright presses it. */
const boundKeyCombinations = [
  'Control+s',
  'Control+Alt+v',
  'Control+Alt+e',
  'Control+o',
  'Control+e',
  'Control+Shift+E',
  'Control+p',
  'Control+Alt+p',
  'Control+1',
  'Control+2',
  'Control+3',
  'Control+4',
  'Control+Shift+1',
  'Control+Shift+2',
  'Control+Shift+3',
  'Control+Shift+4',
  'Control+Shift+5',
  'F8',
]

const readDoc = (editor: Locator) =>
  editor.evaluate((element) => JSON.parse(JSON.stringify((element as any).doc)))

const writeDoc = (editor: Locator, doc: unknown) =>
  editor.evaluate((element, doc) => {
    ;(element as any).doc = doc
  }, doc)

async function openDocumentSection(editor: Locator) {
  await editor.getByTestId('menu_entry-/document').click()
  return editor.getByTestId('attribute-document-title').locator('input')
}

async function openDocumentInJsonTab(
  page: Page,
  editor: Locator,
  doc: unknown,
) {
  await writeDoc(editor, doc)
  await editor.getByTestId('tab_button-SOURCE').click()
  await expect(
    editor.locator('.monaco-editor .view-line').first(),
  ).toBeVisible()
  // The squiggles are set once the debounced validation has run.
  await expect(editor.locator('.squiggly-error').first()).toBeVisible()
}

/** Whether the element is what the user hits at each of its corners. */
const isNotClipped = (locator: Locator) =>
  locator.evaluate((element) => {
    const root = element.getRootNode() as ShadowRoot
    const { left, right, top, bottom } = element.getBoundingClientRect()
    return [
      [left + 2, top + 2],
      [right - 2, top + 2],
      [left + 2, bottom - 2],
      [right - 2, bottom - 2],
    ].every(([x, y]) => element.contains(root.elementFromPoint(x, y)))
  })

const readDownload = async (download: Download) =>
  readFileSync(await download.path(), 'utf-8')

/**
 * Exports an invalid document, which asks for a confirmation first. Returns
 * the pending download.
 */
async function exportAs(editor: Locator, page: Page, format: string) {
  await editor.getByTestId('new_export_document_button').click()
  await editor.getByTestId(`export_document-${format}_selector_button`).click()
  const download = page.waitForEvent('download')
  await editor.getByTestId('export_document-export_document_button').click()
  await editor.getByTestId('alert-confirm_button').click()
  return download
}

/**
 * Counts the listeners that are registered on `window` and `document`, per
 * event type and capture flag, as `window.__listenerCounts()`.
 */
async function countListeners(page: Page) {
  await page.addInitScript(() => {
    const registered = new Map<string, Set<unknown>>()
    const keyOf = (target: unknown, type: string, options: unknown) => {
      const capture =
        typeof options === 'boolean' ? options : !!(options as any)?.capture
      return `${target === window ? 'window' : 'document'}:${type}:${capture}`
    }
    const { addEventListener, removeEventListener } = EventTarget.prototype
    EventTarget.prototype.addEventListener = function (
      type,
      listener,
      options,
    ) {
      if (this === window || this === document) {
        const key = keyOf(this, type, options)
        registered.set(key, (registered.get(key) ?? new Set()).add(listener))
      }
      return addEventListener.call(this, type, listener, options)
    }
    EventTarget.prototype.removeEventListener = function (
      type,
      listener,
      options,
    ) {
      if (this === window || this === document) {
        registered.get(keyOf(this, type, options))?.delete(listener)
      }
      return removeEventListener.call(this, type, listener, options)
    }
    ;(window as any).__listenerCounts = () =>
      Object.fromEntries(
        [...registered].map(([key, listeners]) => [key, listeners.size]),
      )
  })
}

const listenerCounts = (page: Page) =>
  page.evaluate(
    () => (window as any).__listenerCounts() as Record<string, number>,
  )

test.describe('<secvisogram-editor> contract', () => {
  test('does not fetch app configuration or call the CMS backend', async ({
    page,
  }) => {
    const { editor, externalRequests } = await openEditor(page)

    await expect(editor.getByTestId('new_export_document_button')).toBeVisible()
    await expect(editor.getByTestId('save_button')).toHaveCount(0)
    await expect(editor.getByTestId('tab_button-DOCUMENTS')).toHaveCount(0)
    expect(externalRequests).toEqual([])
  })

  test('loads a document written to doc, reads it live and reloads on every write', async ({
    page,
  }) => {
    const { editor } = await openEditor(page)

    const first = csafDocument('2.0', 'First hosted advisory')
    await writeDoc(editor, first)
    await expect.poll(() => readDoc(editor)).toEqual(first)
    const titleInput = await openDocumentSection(editor)
    await expect(titleInput).toHaveValue('First hosted advisory')

    await titleInput.fill('Edited inside the editor')
    await expect
      .poll(async () => (await readDoc(editor)).document.title)
      .toEqual('Edited inside the editor')

    await writeDoc(editor, first)
    await expect(titleInput).toHaveValue('First hosted advisory')
    await expect.poll(() => readDoc(editor)).toEqual(first)
  })

  test('emits csaf-change for edits but not for writes of doc', async ({
    page,
  }) => {
    const { editor } = await openEditor(page)

    await writeDoc(editor, csafDocument('2.0', 'Hosted advisory'))
    const titleInput = await openDocumentSection(editor)
    await expect(titleInput).toHaveValue('Hosted advisory')
    // Wait for the debounced validation of the loaded document.
    await expect.poll(() => eventsOf(page, 'csaf-validate')).not.toHaveLength(0)
    expect(await eventsOf(page, 'csaf-change')).toEqual([])

    await titleInput.fill('Edited advisory')

    await expect
      .poll(async () => (await eventsOf(page, 'csaf-change')).at(-1))
      .toMatchObject({
        detail: { doc: { document: { title: 'Edited advisory' } } },
      })
  })

  test('leaves the document lifecycle to the host after an edit', async ({
    page,
  }) => {
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type())
      return dialog.accept()
    })
    const { editor } = await openEditor(page)
    await writeDoc(editor, csafDocument('2.0', 'Hosted advisory'))
    const titleInput = await openDocumentSection(editor)
    await titleInput.fill('Edited advisory')
    await expect
      .poll(async () => (await readDoc(editor)).document.title)
      .toEqual('Edited advisory')

    expect(await page.evaluate(() => 'IS_MODIFIED' in window)).toBe(false)
    expect(
      await page.evaluate(() =>
        window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      ),
    ).toBe(true)

    await page.reload()
    await expect(editor.getByText(translation.menu.formEditor)).toBeVisible()
    expect(dialogs).toEqual([])
  })

  test('asks for confirmation before loading a CSAF 2.1 document', async ({
    page,
  }) => {
    const { editor } = await openEditor(page)
    const initial = await readDoc(editor)
    const csaf21 = csafDocument('2.1', 'Hosted 2.1 advisory')

    await writeDoc(editor, csaf21)
    await editor.getByTestId('beta_version-cancel_button').click()

    await expect(editor.getByTestId('beta_version_dialog')).toBeHidden()
    await expect(editor.locator('#csafVersionSelect')).toHaveValue('v2.0')
    expect(await readDoc(editor)).toEqual(initial)

    await writeDoc(editor, csaf21)
    await editor.getByTestId('beta_version-confirm_button').click()

    await expect(editor.locator('#csafVersionSelect')).toHaveValue('v2.1')
    await expect.poll(() => readDoc(editor)).toEqual(csaf21)
    expect(await eventsOf(page, 'csaf-change')).toEqual([])
  })

  test('loads the locale from the editor asset tree', async ({ page }) => {
    const localeRequests: string[] = []
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.endsWith('/translation.json')) localeRequests.push(pathname)
    })
    const { editor } = await openEditor(page)
    // Registered after the editor is served, so that it takes precedence.
    await page.route(`**${basePath}/locales/de/translation.json`, (route) =>
      route.fulfill({
        json: {
          ...translation,
          menu: { ...translation.menu, formEditor: 'Formular-Editor' },
        },
      }),
    )

    await editor.evaluate((element) => {
      ;(element as any).locale = 'de'
    })

    await expect(editor.getByText('Formular-Editor')).toBeVisible()
    expect(localeRequests).toContain(`${basePath}/locales/de/translation.json`)
  })

  test.describe('keyboard shortcuts', () => {
    const editorTabIsActive = (editor: Locator, tab: string) =>
      expect(editor.getByTestId(`tab_button-${tab}`)).toHaveClass(
        /bg-slate-900/,
      )

    test('ignores key events from outside the editor', async ({ page }) => {
      const { editor } = await openEditor(page)
      // The empty array is pruned if an editor shortcut acts on the document.
      const doc = {
        document: {
          category: 'csaf_base',
          csaf_version: '2.0',
          title: 'Hosted advisory',
          notes: [],
        },
      }
      await writeDoc(editor, doc)
      await expect.poll(() => readDoc(editor)).toEqual(doc)
      await page.evaluate(() => {
        const input = document.createElement('input')
        input.id = 'host-input'
        document.body.prepend(input)
        input.focus()
      })
      await recordKeydowns(page)

      for (const combination of boundKeyCombinations) {
        expect(
          await isDefaultPrevented(page, combination),
          `${combination} is default-prevented`,
        ).toBe(false)
      }

      await editorTabIsActive(editor, 'EDITOR')
      await expect(editor.getByTestId('export_document_dialog')).toHaveCount(0)
      expect(await readDoc(editor)).toEqual(doc)
      expect(await eventsOf(page, 'csaf-change')).toEqual([])
    })

    test('still reacts to key events from inside the editor', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await recordKeydowns(page)
      const titleInput = await openDocumentSection(editor)
      await titleInput.focus()

      expect(await isDefaultPrevented(page, 'Control+2')).toBe(true)
      await editorTabIsActive(editor, 'SOURCE')

      await editor.getByTestId('tab_button-EDITOR').focus()
      expect(await isDefaultPrevented(page, 'Control+Alt+e')).toBe(true)
      await expect(editor.getByTestId('export_document_dialog')).toBeVisible()
    })

    test('acts on the validate shortcut inside the editor if a validatorUrl is set', async ({
      page,
    }) => {
      const validatorUrl = 'https://validator.example.test'
      await page.route(`${validatorUrl}/api/v1/validate`, (route) =>
        route.fulfill({
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': '*',
          },
          json: { isValid: true, tests: [] },
        }),
      )
      const { editor } = await openEditor(page)
      await editor.evaluate((element, url) => {
        ;(element as any).validatorUrl = url
      }, validatorUrl)
      // The binding is registered by the render that shows the button.
      await expect(editor.getByTestId('validate_button')).toBeVisible()
      await recordKeydowns(page)
      await (await openDocumentSection(editor)).focus()

      expect(await isDefaultPrevented(page, 'Control+Alt+v')).toBe(true)
    })

    test('releases the shortcuts when the element is removed from the page', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await recordKeydowns(page)
      await (await openDocumentSection(editor)).focus()
      expect(await isDefaultPrevented(page, 'Control+2')).toBe(true)

      await editor.evaluate((element) => element.remove())

      await expect.poll(() => isDefaultPrevented(page, 'Control+2')).toBe(false)
      for (const combination of boundKeyCombinations) {
        expect(
          await isDefaultPrevented(page, combination),
          `${combination} is default-prevented`,
        ).toBe(false)
      }
    })
  })

  test.describe('embedded restrictions', () => {
    test('locks the tracking fields', async ({ page }) => {
      const { editor } = await openEditor(page)
      await writeDoc(editor, csafDocument('2.0', 'Hosted advisory'))
      await editor.getByTestId('layer-button-optional').click()

      await editor.getByTestId('menu_entry-/document/tracking').click()
      await editor
        .getByTestId('menu_entry-/document/tracking/generator')
        .click()
      await editor
        .getByTestId('menu_entry-/document/tracking/generator/engine')
        .click()
      await expect(
        editor
          .getByTestId('attribute-document-tracking-generator-engine-name')
          .locator('input'),
      ).toBeDisabled()
    })

    test('offers no way to add or delete revision-history items', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await writeDoc(editor, {
        document: {
          category: 'csaf_base',
          csaf_version: '2.0',
          title: 'Hosted advisory',
          tracking: {
            revision_history: [
              {
                date: '2024-01-01T00:00:00.000Z',
                number: '1',
                summary: 'Initial',
              },
            ],
          },
        },
      })
      await editor.getByTestId('layer-button-optional').click()
      await editor.getByTestId('menu_entry-/document/tracking').click()

      await expect(
        editor.getByTestId('menu_entry-/document/tracking/revision_history'),
      ).toBeVisible()
      await expect(
        editor.getByTestId(
          'menu_entry-/document/tracking/revision_history-hover_menu_button',
        ),
      ).toHaveCount(0)
      await editor
        .getByTestId('menu_entry-/document/tracking/revision_history')
        .click()
      await expect(
        editor.getByTestId('menu_entry-/document/tracking/revision_history/0'),
      ).toBeVisible()
      await expect(
        editor.getByTestId('document-tracking-revision_history-0-deleteButton'),
      ).toHaveCount(0)
    })

    test('keeps add and delete available for other arrays', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await writeDoc(editor, {
        document: {
          category: 'csaf_base',
          csaf_version: '2.0',
          title: 'Hosted advisory',
          notes: [{ category: 'summary', text: 'A note' }],
        },
      })
      await editor.getByTestId('layer-button-optional').click()

      await expect(
        editor.getByTestId('menu_entry-/document/notes-hover_menu_button'),
      ).toHaveCount(1)
      await editor.getByTestId('menu_entry-/document/notes').click()
      await expect(
        editor.getByTestId('document-notes-0-deleteButton'),
      ).toHaveCount(1)
    })
  })

  test.describe('autoAssignVulnId', () => {
    const csaf21 = (vulnerabilities?: unknown[]) => ({
      document: {
        category: 'csaf_base',
        csaf_version: '2.1',
        title: 'Hosted 2.1 advisory',
      },
      ...(vulnerabilities ? { vulnerabilities } : {}),
    })

    async function openWith(
      page: Page,
      autoAssignVulnId: unknown,
      doc: unknown,
    ) {
      const { editor } = await openEditor(page)
      await editor.evaluate((element, value) => {
        ;(element as any).autoAssignVulnId = value
      }, autoAssignVulnId)
      await writeDoc(editor, doc)
      if ((doc as any).document.csaf_version === '2.1') {
        await editor.getByTestId('beta_version-confirm_button').click()
        await expect(editor.locator('#csafVersionSelect')).toHaveValue('v2.1')
      }
      await editor.getByTestId('layer-button-optional').click()
      return editor
    }

    // The add button sits in a hover-only menu.
    const addVulnerability = (editor: Locator) =>
      editor
        .getByTestId('menu_entry-/vulnerabilities-add_item_button')
        .evaluate((element) => (element as HTMLElement).click())

    const dlVulnIdInput = (editor: Locator, index: number) =>
      editor
        .getByTestId(`attribute-vulnerabilities-${index}-dl_vuln_id`)
        .locator('input')

    test('is off by default and leaves dl_vuln_id empty', async ({ page }) => {
      const editor = await openWith(page, undefined, csaf21())

      await addVulnerability(editor)

      await expect(dlVulnIdInput(editor, 0)).toHaveValue('')
    })

    for (const value of [false, 'true', 1, null, {}]) {
      test(`stays off for the value ${JSON.stringify(value)}`, async ({
        page,
      }) => {
        const editor = await openWith(page, value, csaf21())

        await addVulnerability(editor)

        await expect(dlVulnIdInput(editor, 0)).toHaveValue('')
        expect(
          await editor.evaluate((element) => (element as any).autoAssignVulnId),
        ).toBe(false)
      })
    }

    test('assigns unique IDs to added vulnerabilities when on', async ({
      page,
    }) => {
      const editor = await openWith(page, true, csaf21())

      await addVulnerability(editor)
      await expect(dlVulnIdInput(editor, 0)).toHaveValue('VULN-0001')
      await addVulnerability(editor)
      await expect(dlVulnIdInput(editor, 1)).toHaveValue('VULN-0002')

      await expect
        .poll(async () =>
          (await readDoc(editor)).vulnerabilities.map(
            (vulnerability: any) => vulnerability.dl_vuln_id,
          ),
        )
        .toEqual(['VULN-0001', 'VULN-0002'])
      const [first, second] = (await readDoc(editor)).vulnerabilities
      expect(first.dl_vuln_id).toMatch(/^VULN-[0-9A-Za-z._-]+$/)
      expect(second.dl_vuln_id).not.toBe(first.dl_vuln_id)
    })

    test('keeps existing IDs and continues after the highest one', async ({
      page,
    }) => {
      const editor = await openWith(
        page,
        true,
        csaf21([{ dl_vuln_id: 'VULN-0007', cve: 'CVE-2024-0001' }]),
      )

      await addVulnerability(editor)

      await expect(dlVulnIdInput(editor, 1)).toHaveValue('VULN-0008')
      const { vulnerabilities } = await readDoc(editor)
      expect(vulnerabilities[0]).toEqual({
        dl_vuln_id: 'VULN-0007',
        cve: 'CVE-2024-0001',
      })
    })

    test('lets the user overwrite an assigned ID', async ({ page }) => {
      const editor = await openWith(page, true, csaf21())
      await addVulnerability(editor)
      await expect(dlVulnIdInput(editor, 0)).toHaveValue('VULN-0001')

      await dlVulnIdInput(editor, 0).fill('VULN-MANUAL')

      await expect
        .poll(async () => (await readDoc(editor)).vulnerabilities[0])
        .toEqual({ dl_vuln_id: 'VULN-MANUAL' })
    })

    test('does not touch CSAF 2.0 documents', async ({ page }) => {
      const editor = await openWith(page, true, csafDocument('2.0', 'Hosted'))

      await addVulnerability(editor)

      await expect(
        editor.getByTestId('attribute-vulnerabilities-0-cve'),
      ).toBeAttached()
      expect(JSON.stringify(await readDoc(editor))).not.toContain('dl_vuln_id')
    })

    test('can be switched off again', async ({ page }) => {
      const editor = await openWith(page, true, csaf21())
      await editor.evaluate((element) => {
        ;(element as any).autoAssignVulnId = false
      })

      await addVulnerability(editor)

      await expect(dlVulnIdInput(editor, 0)).toHaveValue('')
    })
  })

  test.describe('backend inertness', () => {
    test('shows no backend version in About', async ({ page }) => {
      const { editor, externalRequests } = await openEditor(page)

      await editor.getByText(translation.menu.about, { exact: true }).click()

      const dialog = editor.getByTestId('about_dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText(translation.aboutModal.version)
      await expect(dialog).not.toContainText(
        translation.aboutModal.backendVersion,
      )
      expect(externalRequests).toEqual([])
    })

    test('offers no New button and opens no dialog for its hotkey', async ({
      page,
    }) => {
      const { editor, externalRequests } = await openEditor(page)

      await expect(
        editor.getByTestId('new_export_document_button'),
      ).toBeVisible()
      await expect(editor.getByTestId('new_document_button')).toHaveCount(0)

      await recordKeydowns(page)
      await (await openDocumentSection(editor)).focus()

      expect(await isDefaultPrevented(page, 'Control+o')).toBe(false)

      await expect(editor.getByTestId('new_document_dialog')).toHaveCount(0)
      expect(externalRequests).toEqual([])
    })

    test('sends no request and shows no error for the save and validate shortcuts', async ({
      page,
    }) => {
      const { editor, externalRequests } = await openEditor(page)
      await writeDoc(editor, csafDocument('2.0', 'Hosted advisory'))
      await recordKeydowns(page)
      await (await openDocumentSection(editor)).focus()

      expect(await isDefaultPrevented(page, 'Control+s')).toBe(false)
      expect(await isDefaultPrevented(page, 'Control+Alt+v')).toBe(false)

      await expect(editor.getByTestId('submit_version')).toHaveCount(0)
      await expect(editor.getByTestId('error_toast_message')).toHaveCount(0)
      expect(externalRequests).toEqual([])
    })

    test('renders no login, logout, user or advisory elements', async ({
      page,
    }) => {
      const { editor, externalRequests } = await openEditor(page)
      await writeDoc(editor, csafDocument('2.0', 'Hosted advisory'))
      await openDocumentSection(editor)

      for (const testId of [
        'login_button',
        'logout_button',
        'user_info',
        'advisory_id',
        'advisory_revision',
        'document_tracking_id',
        'save_button',
        'tab_button-DOCUMENTS',
      ]) {
        await expect(editor.getByTestId(testId)).toHaveCount(0)
      }
      await expect(
        editor.getByText(translation.menu.login, { exact: true }),
      ).toHaveCount(0)
      await expect(
        editor.getByText(translation.menu.logout, { exact: true }),
      ).toHaveCount(0)
      expect(externalRequests).toEqual([])
    })

    test('ignores advisoryId and tab=DOCUMENTS in the host URL', async ({
      page,
    }) => {
      const { editor, externalRequests } = await openEditor(page, {
        search: '?advisoryId=abc&tab=DOCUMENTS',
      })

      await expect(editor.getByTestId('tab_button-EDITOR')).toHaveClass(
        /bg-slate-900/,
      )
      await expect(editor.getByTestId('tab_button-DOCUMENTS')).toHaveCount(0)
      await expect(editor.getByTestId('advisory_id')).toHaveCount(0)
      expect(externalRequests).toEqual([])
    })

    test('does not mention an unsaved file in the export dialog', async ({
      page,
    }) => {
      const { editor, externalRequests } = await openEditor(page)

      await editor.getByTestId('new_export_document_button').click()

      await expect(editor.getByTestId('export_document_dialog')).toBeVisible()
      await expect(
        editor.getByText(translation.exportModal.unsavedFileExportOnlyLocal),
      ).toHaveCount(0)
      expect(externalRequests).toEqual([])
    })
  })

  test.describe('host-supplied documents', () => {
    /** Visits every tab, opens and closes the export dialog. */
    async function expectEditorUsable(
      page: Page,
      editor: Locator,
      pageErrors: string[],
    ) {
      for (const tab of ['SOURCE', 'PREVIEW', 'EDITOR']) {
        await editor.getByTestId(`tab_button-${tab}`).click()
        await expect(editor.getByTestId(`tab_button-${tab}`)).toHaveClass(
          /bg-slate-900/,
        )
      }
      await editor.getByTestId('new_export_document_button').click()
      await expect(editor.getByTestId('export_document_dialog')).toBeVisible()
      await editor.getByTestId('export_document-cancel_button').click()
      await expect(editor.getByTestId('export_document_dialog')).toBeHidden()
      await expect(
        editor.getByText(translation.errorScreen.anErrorOccurred),
      ).toHaveCount(0)
      expect(pageErrors).toEqual([])
    }

    for (const [name, doc] of [
      ['an empty object', {}],
      ['an empty array', []],
      [
        'an object without a document key',
        { vulnerabilities: [{ title: 'x' }] },
      ],
      [
        'a csaf_version the editor does not know',
        {
          document: { category: 'csaf_base', csaf_version: '9.9', title: 'x' },
        },
      ],
      [
        'a csaf_version that is not a string',
        { document: { category: 'csaf_base', csaf_version: 2, title: 'x' } },
      ],
      ['a document without csaf_version', { document: { title: 'x' } }],
    ] as const) {
      test(`stays usable and hands back ${name}`, async ({ page }) => {
        const { editor, pageErrors } = await openEditor(page)

        await writeDoc(editor, doc)

        await expect.poll(() => readDoc(editor)).toEqual(doc)
        await expectEditorUsable(page, editor, pageErrors)
        expect(await readDoc(editor)).toEqual(doc)
        expect(await eventsOf(page, 'csaf-change')).toEqual([])
      })
    }

    for (const [name, doc] of [
      ['a document that is a string', { document: 'x' }],
      ['a document that is null', { document: null }],
      [
        'tracking that is null',
        {
          document: {
            category: 'csaf_base',
            csaf_version: '2.0',
            title: 'x',
            tracking: null,
          },
        },
      ],
    ] as const) {
      test(`stays usable with ${name}`, async ({ page }) => {
        const { editor, pageErrors } = await openEditor(page)

        await writeDoc(editor, doc)

        await expectEditorUsable(page, editor, pageErrors)
      })
    }

    test('says that a document that is a string has no preview', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await writeDoc(editor, { document: 'x' })

      await editor.getByTestId('tab_button-PREVIEW').click()

      await expect(editor.getByTestId('preview_error')).toContainText(
        translation.preview.notAvailable,
      )
      await editor.getByTestId('tab_button-EDITOR').click()
      await expect(editor.getByTestId('tab_button-EDITOR')).toHaveClass(
        /bg-slate-900/,
      )
    })

    test('loads a very large document and keeps reporting edits', async ({
      page,
    }) => {
      test.setTimeout(60_000)
      const { editor } = await openEditor(page)
      const doc = {
        document: {
          category: 'csaf_base',
          csaf_version: '2.0',
          title: 'Large advisory',
          notes: Array.from({ length: 3000 }, (_, i) => ({
            category: 'description',
            text: `Note number ${i}. `.repeat(20),
          })),
        },
      }

      await writeDoc(editor, doc)

      const titleInput = await openDocumentSection(editor)
      await expect(titleInput).toHaveValue('Large advisory')
      await expect
        .poll(() => eventsOf(page, 'csaf-validate'), { timeout: 30_000 })
        .not.toHaveLength(0)
      await titleInput.fill('Edited large advisory')
      await expect
        .poll(async () => (await eventsOf(page, 'csaf-change')).length, {
          timeout: 30_000,
        })
        .toBeGreaterThan(0)
      expect((await readDoc(editor)).document.notes).toHaveLength(3000)

      await editor.getByTestId('tab_button-SOURCE').click()
      await expect(
        editor.locator('.monaco-editor .view-line').first(),
      ).toBeVisible()
      await editor.getByTestId('tab_button-PREVIEW').click()
      await expect(
        editor.frameLocator('iframe#preview').locator('body'),
      ).toContainText('Note number 2999.')
    })
  })

  test.describe('JSON tab', () => {
    const doc = {
      document: {
        title: 'x',
        category: 'csaf_base',
        csaf_version: '2.0',
      },
    }

    test('reports typing as csaf-change', async ({ page }) => {
      const { editor } = await openEditor(page)
      await openDocumentInJsonTab(page, editor, doc)

      await editor.locator('.view-line', { hasText: '"title"' }).click()
      // Between the value and its closing quote, behind the trailing comma.
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.type('yz')

      await expect
        .poll(async () => (await eventsOf(page, 'csaf-change')).at(-1))
        .toMatchObject({ detail: { doc: { document: { title: 'xyz' } } } })
      expect((await readDoc(editor)).document.title).toBe('xyz')
    })

    test('sorts the keys with the Sort button', async ({ page }) => {
      const { editor } = await openEditor(page)
      await openDocumentInJsonTab(page, editor, doc)

      await editor.getByTestId('sort_document_button').click()

      await expect
        .poll(async () =>
          Object.keys(
            (await eventsOf(page, 'csaf-change')).at(-1)?.detail.doc.document ??
              {},
          ),
        )
        .toEqual(['category', 'csaf_version', 'title'])
    })

    test('jumps to the error chosen in the sidebar', async ({ page }) => {
      const { editor } = await openEditor(page)
      await openDocumentInJsonTab(page, editor, doc)

      await editor.getByTestId('sideBar-ERRORS-button').click()
      await editor
        .getByTestId(/^error_card-\/document-/)
        .first()
        .click()

      const cursor = editor.locator('.cursors-layer .cursor')
      const documentLine = editor.locator('.view-line', {
        hasText: '"document"',
      })
      await expect
        .poll(async () => (await cursor.boundingBox())?.y)
        .toBe((await documentLine.boundingBox())?.y)
    })

    test('offers "Set Sidebar Context" in the context menu', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await openDocumentInJsonTab(page, editor, doc)

      await editor
        .locator('.view-line', { hasText: '"category"' })
        .getByText('"category"')
        .click({ button: 'right' })
      await expect(editor.getByText('Set Sidebar Context')).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      await expect(
        editor.getByText(
          `${translation.sidebar.contextSpecificErrors} (/document/category):`,
        ),
      ).toBeVisible()
    })

    test('shows the validation errors when hovering a marked line', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await openDocumentInJsonTab(page, editor, doc)

      const token = editor
        .locator('.view-line', { hasText: '"csaf_version"' })
        .getByText('"csaf_version"')
      const box = (await token.boundingBox())!
      await page.mouse.move(box.x + 5, box.y + box.height / 2)
      await page.mouse.move(box.x + 15, box.y + box.height / 2, { steps: 10 })

      await expect(editor.locator('.monaco-hover:not(.hidden)')).toContainText(
        "must have required property 'publisher'",
      )
    })

    test('hides the hover again once the mouse leaves the editor', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await openDocumentInJsonTab(page, editor, doc)
      const token = editor
        .locator('.view-line', { hasText: '"csaf_version"' })
        .getByText('"csaf_version"')
      const box = (await token.boundingBox())!
      await page.mouse.move(box.x + 5, box.y + box.height / 2)
      await page.mouse.move(box.x + 15, box.y + box.height / 2, { steps: 10 })
      await expect(editor.locator('.monaco-hover:not(.hidden)')).toBeVisible()

      await page.mouse.move(box.x + 15, 700, { steps: 10 })

      await expect(editor.locator('.monaco-hover:not(.hidden)')).toHaveCount(0)
    })

    test('lets the host page see mouse moves outside of the editor', async ({
      page,
    }) => {
      const { editor } = await openEditor(page)
      await openDocumentInJsonTab(page, editor, doc)
      await page.evaluate(() => {
        const moves: string[] = []
        ;(window as any).__mouseMoves = moves
        document.addEventListener('mousemove', (event) =>
          moves.push((event.target as Element).tagName),
        )
      })

      await editor.getByTestId('tab_button-PREVIEW').hover()

      await expect
        .poll(() => page.evaluate(() => (window as any).__mouseMoves))
        .toContain('SECVISOGRAM-EDITOR')
    })
  })

  test.describe('Preview tab', () => {
    const doc = csafDocument('2.0', 'Previewed advisory')

    test('renders the document in an iframe', async ({ page }) => {
      const { editor } = await openEditor(page)
      await writeDoc(editor, doc)

      await editor.getByTestId('tab_button-PREVIEW').click()

      await expect(
        editor.frameLocator('iframe#preview').locator('body'),
      ).toContainText('Previewed advisory')
    })

    test('toggles to the HTML source', async ({ page }) => {
      const { editor } = await openEditor(page)
      await writeDoc(editor, doc)
      await editor.getByTestId('tab_button-PREVIEW').click()
      await expect(editor.locator('iframe#preview')).toBeVisible()

      await editor.locator('label[for=toggleShowRendered]').first().click()

      await expect(editor.locator('iframe#preview')).toHaveCount(0)
      await expect(editor.locator('pre')).toContainText('<!DOCTYPE html>')
      await expect(editor.locator('pre')).toContainText('Previewed advisory')
    })
  })

  test.describe('export', () => {
    const doc = {
      document: {
        category: 'csaf_base',
        csaf_version: '2.0',
        title: 'Exported advisory',
        foo: 'not part of CSAF',
      },
    }

    test('downloads the document as CSAF json', async ({ page }) => {
      const { editor, externalRequests } = await openEditor(page)
      await writeDoc(editor, doc)

      const download = await exportAs(editor, page, 'csaf-json')

      expect(JSON.parse(await readDownload(download))).toEqual(doc)
      expect(externalRequests).toEqual([])
    })

    test('downloads the stripped CSAF json', async ({ page }) => {
      const { editor, externalRequests } = await openEditor(page)
      await writeDoc(editor, doc)

      const download = await exportAs(editor, page, 'csaf-json-stripped')

      const stripped = JSON.parse(await readDownload(download))
      expect(stripped).not.toEqual(doc)
      expect(stripped.document ?? {}).not.toHaveProperty('foo')
      expect(externalRequests).toEqual([])
    })

    test('downloads the document as HTML', async ({ page }) => {
      const { editor, externalRequests } = await openEditor(page)
      await writeDoc(editor, doc)

      const download = await exportAs(editor, page, 'html')

      expect(download.suggestedFilename()).toMatch(/\.html$/)
      const html = await readDownload(download)
      expect(html).toMatch(/^<!DOCTYPE html>/i)
      expect(html).toContain('Exported advisory')
      expect(externalRequests).toEqual([])
    })

    test('prints the document from a hidden iframe as PDF', async ({
      page,
    }) => {
      const { editor, externalRequests } = await openEditor(page)
      await writeDoc(editor, doc)
      await editor.getByTestId('new_export_document_button').click()
      await editor.getByTestId('export_document-pdf_selector_button').click()
      const iframe = editor.getByTestId('pdf_document_iframe')
      await expect(iframe).toBeAttached()
      await expect(iframe).toBeHidden()
      await iframe.evaluate((element) => {
        const printed: string[] = []
        ;(window as any).__printed = printed
        const frame = element as HTMLIFrameElement
        frame.contentWindow!.print = () =>
          printed.push(frame.contentDocument!.body.textContent ?? '')
      })

      await editor.getByTestId('export_document-export_document_button').click()

      await expect
        .poll(() => page.evaluate(() => (window as any).__printed))
        .toEqual([expect.stringContaining('Exported advisory')])
      expect(externalRequests).toEqual([])
    })
  })

  test.describe('floating panels', () => {
    const doc = {
      document: {
        category: 'csaf_base',
        csaf_version: '2.0',
        title: 'Advisory with a weakness',
      },
      vulnerabilities: [
        { cwe: { id: 'CWE-79', name: 'Cross-site Scripting' } },
      ],
    }

    // The editor clips to its own box, so a host gives it a height.
    const openSizedEditor = async (page: Page) => {
      const opened = await openEditor(page)
      await opened.editor.evaluate((element) => {
        element.style.height = '100vh'
      })
      return opened
    }

    test('shows the CWE search results inside the editor and lets the user pick one', async ({
      page,
    }) => {
      const { editor } = await openSizedEditor(page)
      await writeDoc(editor, doc)
      await editor.getByTestId('menu_entry-/vulnerabilities').click()
      await editor.getByTestId('menu_entry-/vulnerabilities/0').click()
      await editor.getByTestId('menu_entry-/vulnerabilities/0/cwe').click()
      const input = editor
        .getByTestId('attribute-vulnerabilities-0-cwe-id')
        .locator('input')

      await input.fill('CWE-7')

      const option = editor.getByRole('listbox').getByRole('option').first()
      await expect(option).toBeVisible()
      expect(await isNotClipped(editor.getByRole('listbox'))).toBe(true)
      await input.press('Enter')

      await expect(input).toHaveValue('CWE-7')
      await expect
        .poll(async () => (await eventsOf(page, 'csaf-change')).at(-1))
        .toMatchObject({
          detail: {
            doc: { vulnerabilities: [{ cwe: { id: 'CWE-7' } }] },
          },
        })
    })

    test('renders dropdown options inside the editor, not on the host page', async ({
      page,
    }) => {
      const { editor } = await openSizedEditor(page)
      await writeDoc(editor, doc)
      await openDocumentSection(editor)

      await editor
        .getByTestId('attribute-document-category')
        .locator('input')
        .click()

      await expect(editor.getByRole('listbox')).toBeVisible()
      expect(await isNotClipped(editor.getByRole('listbox'))).toBe(true)
      expect(
        await page.evaluate(
          () => document.querySelectorAll('[role=listbox]').length,
        ),
      ).toBe(0)
    })
  })

  test.describe('lifecycle', () => {
    test('keeps the last document and registers no listener twice when the element is removed and added again', async ({
      page,
    }) => {
      await countListeners(page)
      const { editor } = await openEditor(page)
      await writeDoc(editor, csafDocument('2.0', 'Lifecycle advisory'))
      await (await openDocumentSection(editor)).fill('Edited before removal')
      await expect
        .poll(async () => (await readDoc(editor)).document.title)
        .toBe('Edited before removal')
      await expect
        .poll(() => eventsOf(page, 'csaf-validate'))
        .not.toHaveLength(0)
      const changes = await eventsOf(page, 'csaf-change')
      const reattach = async () => {
        await page.evaluate(async () => {
          const element = document.querySelector('secvisogram-editor')!
          element.remove()
          await new Promise((resolve) => setTimeout(resolve))
          document.body.append(element)
        })
        await expect(
          editor.getByTestId('new_export_document_button'),
        ).toBeVisible()
      }

      // Both snapshots are taken on a freshly mounted editor.
      await reattach()
      const listeners = await listenerCounts(page)
      expect(listeners['document:keydown:false']).toBeGreaterThan(0)
      await reattach()
      await reattach()
      await reattach()
      expect(await listenerCounts(page)).toEqual(listeners)

      expect((await readDoc(editor)).document.title).toBe(
        'Edited before removal',
      )
      const titleInput = await openDocumentSection(editor)
      await expect(titleInput).toHaveValue('Edited before removal')
      await recordKeydowns(page)
      await titleInput.focus()
      expect(await isDefaultPrevented(page, 'Control+2')).toBe(true)
      await editor.getByTestId('tab_button-SOURCE').waitFor()
      await page.evaluate(() => {
        const input = document.createElement('input')
        document.body.prepend(input)
        input.focus()
      })
      expect(await isDefaultPrevented(page, 'Control+1')).toBe(false)
      expect(await eventsOf(page, 'csaf-change')).toEqual(changes)
    })
  })

  test.describe('validation', () => {
    const validatorUrl = 'https://validator.example.test'

    test('emits csaf-validate with the client result', async ({ page }) => {
      const { editor } = await openEditor(page)

      await writeDoc(editor, csafDocument('2.0', 'Incomplete advisory'))

      await expect
        .poll(async () => (await eventsOf(page, 'csaf-validate')).at(-1))
        .toMatchObject({ detail: { valid: false } })
      const [{ detail }] = (await eventsOf(page, 'csaf-validate')).slice(-1)
      expect(detail.errors.length).toBeGreaterThan(0)
      expect(detail.errors[0]).toEqual({
        type: expect.stringMatching(/^(error|warning|info)$/),
        instancePath: expect.any(String),
        message: expect.any(String),
      })
    })

    test('offers remote validation only when validatorUrl is set', async ({
      page,
    }) => {
      const { editor, externalRequests } = await openEditor(page)
      await expect(
        editor.getByTestId('new_export_document_button'),
      ).toBeVisible()
      await expect(editor.getByTestId('validate_button')).toHaveCount(0)
      expect(externalRequests).toEqual([])

      await editor.evaluate((element, url) => {
        ;(element as any).validatorUrl = url
      }, validatorUrl)
      await expect(editor.getByTestId('validate_button')).toBeVisible()

      await editor.evaluate((element) => {
        ;(element as any).validatorUrl = undefined
      })
      await expect(editor.getByTestId('validate_button')).toHaveCount(0)
    })

    test('merges the remote result into the client result until the document is edited', async ({
      page,
    }) => {
      const remoteRequests: unknown[] = []
      await page.route(`${validatorUrl}/api/v1/validate`, (route) => {
        const headers = {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
        }
        if (route.request().method() === 'OPTIONS') {
          return route.fulfill({ status: 204, headers })
        }
        remoteRequests.push(route.request().postDataJSON())
        return route.fulfill({
          headers,
          json: {
            isValid: false,
            tests: [
              {
                errors: [{ instancePath: '/remote/error', message: 'remote' }],
                warnings: [
                  { instancePath: '/remote/warning', message: 'remote' },
                ],
                infos: [{ instancePath: '/remote/info', message: 'remote' }],
              },
            ],
          },
        })
      })
      const { editor } = await openEditor(page)
      await editor.evaluate((element, url) => {
        ;(element as any).validatorUrl = url
      }, validatorUrl)
      await writeDoc(editor, csafDocument('2.0', 'Remote advisory'))
      await expect
        .poll(() => eventsOf(page, 'csaf-validate'))
        .not.toHaveLength(0)
      const clientOnly = (await eventsOf(page, 'csaf-validate')).at(-1)!

      await editor.getByTestId('validate_button').click()

      await expect
        .poll(async () => (await eventsOf(page, 'csaf-validate')).at(-1))
        .not.toEqual(clientOnly)
      const { detail } = (await eventsOf(page, 'csaf-validate')).at(-1)!
      expect(detail.valid).toBe(false)
      expect(detail.errors).toEqual([
        ...clientOnly.detail.errors,
        { type: 'error', instancePath: '/remote/error', message: 'remote' },
        { type: 'warning', instancePath: '/remote/warning', message: 'remote' },
        { type: 'info', instancePath: '/remote/info', message: 'remote' },
      ])
      expect(remoteRequests).toHaveLength(1)
      expect(remoteRequests[0]).toMatchObject({
        document: { document: { title: 'Remote advisory' } },
      })

      const titleInput = await openDocumentSection(editor)
      await titleInput.fill('Edited remote advisory')
      await expect
        .poll(async () => (await eventsOf(page, 'csaf-validate')).at(-1))
        .toMatchObject({ detail: { errors: expect.any(Array) } })
      await expect
        .poll(async () =>
          (await eventsOf(page, 'csaf-validate'))
            .at(-1)!
            .detail.errors.some((e: any) =>
              e.instancePath.startsWith('/remote'),
            ),
        )
        .toBe(false)
    })

    test('shows a notification, but reports no result, if the validator is unreachable', async ({
      page,
    }) => {
      await page.route(`${validatorUrl}/api/v1/validate`, (route) =>
        route.fulfill({
          status: 503,
          headers: { 'access-control-allow-origin': '*' },
          body: 'unavailable',
        }),
      )
      const { editor } = await openEditor(page)
      await editor.evaluate((element, url) => {
        ;(element as any).validatorUrl = url
      }, validatorUrl)
      await writeDoc(editor, csafDocument('2.0', 'Unvalidated advisory'))
      await expect
        .poll(() => eventsOf(page, 'csaf-validate'))
        .not.toHaveLength(0)
      const before = await eventsOf(page, 'csaf-validate')

      await editor.getByTestId('validate_button').click()

      await expect(editor.getByTestId('error_toast_message')).toBeVisible()
      expect(await eventsOf(page, 'csaf-validate')).toEqual(before)
    })
  })
})

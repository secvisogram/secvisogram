import type { Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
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

  return { editor, externalRequests }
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

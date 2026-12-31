import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

function csafDocument(vulnerabilities: unknown[], dlVulnIds: string[] = ['']) {
  return {
    document: {
      category: 'csaf_security_advisory',
      csaf_version: '2.1',
      title: 'Example advisory',
      involvement: {
        actions: [{ action_id: 'ACT-0001', dl_vuln_ids: dlVulnIds }],
      },
    },
    vulnerabilities,
  }
}

/**
 * Loads `doc` through the JSON tab and opens the first `dl_vuln_ids` item of
 * the first action in the form editor.
 */
async function openFirstDlVulnIdsItem(page: Page, doc: unknown) {
  await page.addInitScript(() => {
    ;(window as any).Cypress = true
  })
  await page.route(
    '/.well-known/appspecific/de.bsi.secvisogram.json',
    (route) => route.fulfill({ status: 404, json: {} }),
  )
  const fileURL = 'https://example.com/doc.json'
  await page.route(fileURL, (route) => route.fulfill({ json: doc }))

  await page.goto('?tab=EDITOR')
  await page.getByTestId('new_document_button').click()
  await page.getByTestId('new_document-url_button').click()
  await page.getByTestId('new_document-url_input').fill(fileURL)
  await page.getByTestId('new_document-create_document_button').click()
  // A CSAF 2.1 document asks to switch to the beta mode first.
  await page.getByTestId('beta_version-confirm_button').click()
  await expect(page.locator('#csafVersionSelect')).toHaveValue('v2.1')

  await page.getByTestId('tab_button-EDITOR').click()
  // The involvement is an optional field, hidden on the default relevance levels.
  await page.getByTestId('layer-button-optional').click()
  await openDlVulnIdsItem(page, 0)
}

/** Opens the item of the first action in the form editor's menu. */
async function openDlVulnIdsItem(page: Page, index: number) {
  const action = 'menu_entry-/document/involvement/actions'
  await page.getByTestId('menu_entry-/document').click()
  await page.getByTestId('menu_entry-/document/involvement').click()
  await page.getByTestId(action).click()
  await page.getByTestId(`${action}/0`).click()
  await page.getByTestId(`${action}/0/dl_vuln_ids`).click()
  await page.getByTestId(`${action}/0/dl_vuln_ids/${index}`).click()
}

function input(page: Page, index = 0) {
  return page
    .getByTestId(
      `attribute-document-involvement-actions-0-dl_vuln_ids-${index}`,
    )
    .locator('input')
}

/** The entries of the open list; the page has other `option` elements. */
function options(page: Page, name?: string) {
  return page.getByRole('listbox').getByRole('option', name ? { name } : {})
}

async function readDoc(page: Page) {
  await page.getByTestId('tab_button-SOURCE').click()
  await page.waitForFunction(() => (window as any).MONACO_EDITOR !== undefined)
  return page.evaluate(() =>
    JSON.parse((window as any).MONACO_EDITOR.getModel().getValue()),
  )
}

test.describe('combobox for the dl_vuln_ids of an action', () => {
  test('lists the dl_vuln_id of all vulnerabilities in natural order', async ({
    page,
  }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([
        { dl_vuln_id: 'VULN-10' },
        { title: 'No ID' },
        { dl_vuln_id: 'VULN-2' },
        { dl_vuln_id: 'VULN-2' },
      ]),
    )

    await input(page).click()

    await expect(options(page)).toHaveText(['VULN-2', 'VULN-10'])
  })

  test('filters the list while typing', async ({ page }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([
        { dl_vuln_id: 'VULN-0001' },
        { dl_vuln_id: 'VULN-0002' },
        { dl_vuln_id: 'VULN-CVE-2024-0001' },
      ]),
    )

    await input(page).fill('cve')

    await expect(options(page)).toHaveText(['VULN-CVE-2024-0001'])
  })

  test('fills the field with the selected entry', async ({ page }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([{ dl_vuln_id: 'VULN-0001' }, { dl_vuln_id: 'VULN-0002' }]),
    )

    await input(page).click()
    await options(page, 'VULN-0002').click()

    await expect(input(page)).toHaveValue('VULN-0002')
    const doc = await readDoc(page)
    expect(doc.document.involvement.actions[0].dl_vuln_ids).toEqual([
      'VULN-0002',
    ])
  })

  test('keeps an ID that another item already uses in the list', async ({
    page,
  }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument(
        [{ dl_vuln_id: 'VULN-0001' }, { dl_vuln_id: 'VULN-0002' }],
        ['VULN-0001', ''],
      ),
    )
    await openDlVulnIdsItem(page, 1)

    await input(page, 1).click()

    await expect(options(page)).toHaveText(['VULN-0001', 'VULN-0002'])
  })

  test('selects an entry with the arrow keys and Enter', async ({ page }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([{ dl_vuln_id: 'VULN-0001' }, { dl_vuln_id: 'VULN-0002' }]),
    )

    await input(page).click()
    await input(page).press('ArrowDown')
    await input(page).press('ArrowDown')
    await input(page).press('Enter')

    await expect(input(page)).toHaveValue('VULN-0002')
  })

  test('keeps free text input and takes it over on Enter', async ({ page }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([{ dl_vuln_id: 'VULN-0001' }, { dl_vuln_id: 'VULN-0010' }]),
    )

    await input(page).fill('VULN-001')
    await input(page).press('Enter')

    await expect(input(page)).toHaveValue('VULN-001')
    const doc = await readDoc(page)
    expect(doc.document.involvement.actions[0].dl_vuln_ids).toEqual([
      'VULN-001',
    ])
  })

  test('keeps the text of a value that no vulnerability has', async ({
    page,
  }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([{ dl_vuln_id: 'VULN-0001' }], ['VULN-0099']),
    )

    await expect(input(page)).toHaveValue('VULN-0099')
    await input(page).click()
    await page.keyboard.press('Escape')
    await input(page).blur()

    const doc = await readDoc(page)
    expect(doc.document.involvement.actions[0].dl_vuln_ids).toEqual([
      'VULN-0099',
    ])
  })

  test('reflects a changed dl_vuln_id of a vulnerability', async ({ page }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([{ dl_vuln_id: 'VULN-0001' }]),
    )
    await input(page).click()
    await expect(options(page)).toHaveText(['VULN-0001'])
    await page.keyboard.press('Escape')

    await page.getByTestId('menu_entry-/vulnerabilities').click()
    await page.getByTestId('menu_entry-/vulnerabilities/0').click()
    await page
      .getByTestId('attribute-vulnerabilities-0-dl_vuln_id')
      .locator('input')
      .fill('VULN-0007')
    await openDlVulnIdsItem(page, 0)
    await input(page).click()

    await expect(options(page)).toHaveText(['VULN-0007'])
  })

  test('validates the text while typing', async ({ page }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([{ dl_vuln_id: 'VULN-0001' }]),
    )
    const item = page.getByTestId(
      'attribute-document-involvement-actions-0-dl_vuln_ids-0',
    )

    await input(page).fill('not-a-vuln-id')
    await expect(item.locator('li')).not.toHaveCount(0)

    await input(page).fill('VULN-0001')
    await expect(item.locator('li')).toHaveCount(0)
  })

  test('explains the empty list', async ({ page }) => {
    await openFirstDlVulnIdsItem(page, csafDocument([{ title: 'No ID' }]))

    await expect(
      page
        .getByTestId('attribute-document-involvement-actions-0-dl_vuln_ids-0')
        .getByText(
          'No vulnerability has a document-local Vuln ID yet, enter one',
        ),
    ).toBeVisible()
    await input(page).click()
    await expect(options(page)).toHaveCount(0)
  })

  test('does not show the hint if there are IDs', async ({ page }) => {
    await openFirstDlVulnIdsItem(
      page,
      csafDocument([{ dl_vuln_id: 'VULN-0001' }]),
    )

    await expect(page.getByText('No vulnerability has a')).toHaveCount(0)
  })
})

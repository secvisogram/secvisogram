import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

const dlVulnIdPath = 'vulnerabilities-0-dl_vuln_id'

function csafDocument(content: Record<string, unknown>) {
  return {
    document: {
      category: 'csaf_security_advisory',
      csaf_version: '2.1',
      title: 'Example advisory',
    },
    ...content,
  }
}

const action = (actionId: string, dlVulnIds?: string[]) => ({
  action_id: actionId,
  category: 'assessment',
  ...(dlVulnIds ? { dl_vuln_ids: dlVulnIds } : {}),
})

/**
 * Loads `doc` through the JSON tab and opens the first vulnerability in the
 * form editor.
 */
async function openFirstVulnerability(page: Page, doc: unknown) {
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
  // dl_vuln_id is an optional field, hidden on the default relevance levels.
  await page.getByTestId('layer-button-optional').click()
  await page.getByTestId('menu_entry-/vulnerabilities').click()
  await page.getByTestId('menu_entry-/vulnerabilities/0').click()
}

async function readDoc(page: Page) {
  await page.getByTestId('tab_button-SOURCE').click()
  await page.waitForFunction(() => (window as any).MONACO_EDITOR !== undefined)
  return page.evaluate(() =>
    JSON.parse((window as any).MONACO_EDITOR.getModel().getValue()),
  )
}

test.describe('actions linked to a vulnerability from dl_vuln_id', () => {
  test('offers neither control for a vulnerability without dl_vuln_id', async ({
    page,
  }) => {
    await openFirstVulnerability(
      page,
      csafDocument({
        vulnerabilities: [{ title: 'No ID' }],
        document: { ...csafDocument({}).document },
      }),
    )

    await expect(page.getByTestId(`attribute-${dlVulnIdPath}`)).toBeVisible()
    await expect(
      page.getByTestId(`${dlVulnIdPath}-addActionButton`),
    ).toHaveCount(0)
    await expect(page.getByTestId(`${dlVulnIdPath}-selectAction`)).toHaveCount(
      0,
    )
  })

  test('adds a new action and creates involvement, if there is none', async ({
    page,
  }) => {
    await openFirstVulnerability(
      page,
      csafDocument({ vulnerabilities: [{ dl_vuln_id: 'VULN-0001' }] }),
    )

    await page.getByTestId(`${dlVulnIdPath}-addActionButton`).click()

    await expect(
      page.getByTestId(`${dlVulnIdPath}-addActionButton`),
    ).toHaveCount(0)
    await expect(page.getByTestId(`${dlVulnIdPath}-selectAction`)).toHaveCount(
      0,
    )
    const doc = await readDoc(page)
    expect(doc.document.involvement).toEqual({
      actions: [{ action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0001'] }],
    })
    expect(doc.vulnerabilities).toEqual([{ dl_vuln_id: 'VULN-0001' }])
  })

  test('offers a dropdown with the existing actions instead of the button', async ({
    page,
  }) => {
    await openFirstVulnerability(
      page,
      csafDocument({
        document: {
          ...csafDocument({}).document,
          involvement: {
            actions: [action('ACT-0001', ['VULN-0002']), action('ACT-0002')],
          },
        },
        vulnerabilities: [{ dl_vuln_id: 'VULN-0001' }],
      }),
    )

    await expect(
      page.getByTestId(`${dlVulnIdPath}-addActionButton`),
    ).toHaveCount(0)
    const select = page.getByTestId(`${dlVulnIdPath}-selectAction`)
    await expect(select.locator('option')).toHaveText([
      'Select action',
      'ACT-0001 (assessment)',
      'ACT-0002 (assessment) - applies to all vulnerabilities, removes this ID',
    ])
  })

  test('adds the ID to the selected action only', async ({ page }) => {
    await openFirstVulnerability(
      page,
      csafDocument({
        document: {
          ...csafDocument({}).document,
          involvement: {
            actions: [
              action('ACT-0001', ['VULN-0002']),
              action('ACT-0002', ['VULN-0003']),
            ],
          },
        },
        vulnerabilities: [{ dl_vuln_id: 'VULN-0001' }],
      }),
    )

    await page
      .getByTestId(`${dlVulnIdPath}-selectAction`)
      .selectOption({ label: 'ACT-0002 (assessment)' })

    await expect(page.getByTestId(`${dlVulnIdPath}-selectAction`)).toHaveCount(
      0,
    )
    const doc = await readDoc(page)
    expect(doc.document.involvement.actions).toEqual([
      action('ACT-0001', ['VULN-0002']),
      action('ACT-0002', ['VULN-0003', 'VULN-0001']),
    ])
    expect(doc.vulnerabilities).toEqual([{ dl_vuln_id: 'VULN-0001' }])
  })

  test('removes the ID if the selected action applies to all vulnerabilities', async ({
    page,
  }) => {
    const actions = [action('ACT-0001', ['VULN-0002']), action('ACT-0002')]
    await openFirstVulnerability(
      page,
      csafDocument({
        document: {
          ...csafDocument({}).document,
          involvement: { actions },
        },
        vulnerabilities: [{ dl_vuln_id: 'VULN-0001', title: 'Keep me' }],
      }),
    )

    await page.getByTestId(`${dlVulnIdPath}-selectAction`).selectOption('1') // position of ACT-0002 in `actions`

    await expect(
      page.getByTestId(`attribute-${dlVulnIdPath}`).locator('input'),
    ).toHaveValue('')
    await expect(page.getByTestId(`${dlVulnIdPath}-selectAction`)).toHaveCount(
      0,
    )
    const doc = await readDoc(page)
    expect(doc.document.involvement.actions).toEqual(actions)
    expect(doc.vulnerabilities).toEqual([{ title: 'Keep me' }])
  })

  test('offers nothing if an action already names the ID', async ({ page }) => {
    await openFirstVulnerability(
      page,
      csafDocument({
        document: {
          ...csafDocument({}).document,
          involvement: {
            actions: [action('ACT-0001'), action('ACT-0002', ['VULN-0001'])],
          },
        },
        vulnerabilities: [{ dl_vuln_id: 'VULN-0001' }],
      }),
    )

    await expect(page.getByTestId(`attribute-${dlVulnIdPath}`)).toBeVisible()
    await expect(
      page.getByTestId(`${dlVulnIdPath}-addActionButton`),
    ).toHaveCount(0)
    await expect(page.getByTestId(`${dlVulnIdPath}-selectAction`)).toHaveCount(
      0,
    )
  })

  test('offers the button as soon as a typed ID is entered', async ({
    page,
  }) => {
    await openFirstVulnerability(
      page,
      csafDocument({ vulnerabilities: [{ title: 'No ID yet' }] }),
    )
    await expect(
      page.getByTestId(`${dlVulnIdPath}-addActionButton`),
    ).toHaveCount(0)

    await page
      .getByTestId(`attribute-${dlVulnIdPath}`)
      .locator('input')
      .fill('VULN-0042')

    await page.getByTestId(`${dlVulnIdPath}-addActionButton`).click()

    const doc = await readDoc(page)
    expect(doc.document.involvement.actions).toEqual([
      { action_id: 'ACT-0001', dl_vuln_ids: ['VULN-0042'] },
    ])
  })
})

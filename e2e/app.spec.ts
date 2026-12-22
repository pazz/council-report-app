import { expect, test, type Page } from '@playwright/test'

// A 2x3 PNG standing in for every photo.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGOcVhHFwMDAxMDAgKAAG0gBbglfL4oAAAAASUVORK5CYII=',
  'base64',
)
const photo = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG })

test.use({ geolocation: { latitude: 53.3925, longitude: -2.9405 }, permissions: ['geolocation'] })

// No test touches the network: look-ups and map tiles come from fixtures.
async function start(page: Page) {
  const cors = { 'access-control-allow-origin': '*' }
  await page.route('https://nominatim.openstreetmap.org/**', (r) =>
    r.fulfill({ headers: cors, json: { address: { road: 'Smithdown Road' } } }),
  )
  await page.route('https://api.postcodes.io/**', (r) =>
    r.fulfill({ headers: cors, json: { result: [{ postcode: 'L15 3JL', admin_ward: 'Greenbank Park', admin_district: 'Liverpool' }] } }),
  )
  await page.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'image/png', body: PNG }))
  page.on('dialog', (d) => d.accept())
  await page.goto('/')
}

async function takePhoto(page: Page) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByText('Take photo').click()
  await (await chooser).setFiles(photo('camera.png'))
}

test('photos at one place become a spot and a batch report', async ({ page }) => {
  await start(page)
  await takePhoto(page)
  await expect(page.getByText('Smithdown Road')).toBeVisible()
  await page.getByLabel('Registration').fill('ab12 cde') // the one photo of the ride so far
  await takePhoto(page)
  await expect(page.getByText('2 photos', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Smithdown Road, L15 3JL' })).toBeVisible()
  await page.getByRole('button', { name: 'Select all in Smithdown Road' }).click()
  await page.getByRole('button', { name: 'Make spot' }).click()
  await expect(page.getByRole('heading', { name: 'Smithdown Road' })).toBeVisible()

  await page.getByRole('link', { name: 'Report 2 photos' }).click()
  await page.getByRole('button', { name: 'Parking in the cycle lane' }).click()
  await page.getByRole('link', { name: 'Next' }).click()
  await page.getByLabel('People walking').check()
  await page.getByRole('link', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Read and edit' }).first().click()
  const what = page.getByLabel('How and when restrictions are ignored')
  await expect(what).toHaveValue(/I photographed 2 vehicles parked there\./)
  await expect(what).toHaveValue(/This puts people cycling and people walking at risk\./)
  await what.fill('My own words.')
  await page.getByRole('button', { name: 'Close' }).click()

  // The phone's back button goes one step back; the edited text is still there afterwards.
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Who is put at risk?' })).toBeVisible()
  await page.goForward()
  await expect(page.getByText('My own words.')).toBeVisible()
  await expect(page.getByText(/^Dear Councillor/)).toBeVisible()

  // Sent to the council, the letter can still follow; both make one report.
  await page.getByRole('button', { name: 'Mark as sent: Council parking form' }).click()
  await expect(page.getByText('Sent', { exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: 'Mark as sent: Email the councillors' }).click()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(page.getByRole('heading', { name: '2 photos reported' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to the spot' }).click()
  await expect(page.getByText('Nothing new to report.')).toBeVisible()
  await expect(page.getByText('Today, council form and letter to the councillors, 2 photos')).toHaveCount(1)

  await page.getByRole('button', { name: 'Spot details and councillors' }).click()
  await expect(page.getByLabel('Email the report to')).toHaveValue(/@liverpool\.gov\.uk/)
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // A later photo at the same place joins the spot by itself.
  await page.getByRole('link', { name: 'Capture', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Last 24 hours' })).toBeVisible()
  await takePhoto(page)
  await expect(page.getByRole('link', { name: 'in a spot' }).first()).toBeVisible()
})

test('tapping a photo selects it; the ⓘ button opens it', async ({ page }) => {
  await start(page)
  await takePhoto(page)
  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  const tile = page.getByRole('button', { name: /^Select Today/ })
  await tile.click()
  await expect(tile).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('1 photo selected')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: /^Open photo / }).click()
  await expect(page.getByRole('dialog', { name: /^Today/ })).toBeVisible()
})

test('a photo is saved even when the GPS never answers', async ({ page }) => {
  // As on Android while Chrome's location prompt sits behind the camera: no answer at all.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = () => {}
  })
  await start(page)
  await takePhoto(page)
  await expect(page.getByText(/Saved in [\d.]+ s\. Waiting for the GPS position…/)).toBeVisible()
  await expect(page.getByText('1 photo', { exact: true })).toBeVisible()
})

test('an imported still takes its time from the file name and its place from the map', async ({ page }) => {
  await start(page)
  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  await page.getByText('Import pictures').locator('input').setInputFiles(photo('2026-03-04_08-15-02.png'))
  await expect(page.getByText('Imported 1.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Needs a location' })).toBeVisible()
  await page.getByRole('button', { name: /^Open photo 4 Mar.* 08:15$/ }).click()
  await page.getByRole('button', { name: 'Set location' }).click()
  await page.locator('.map').click()
  await page.getByRole('button', { name: 'Use this location' }).click()
  await expect(page.getByRole('dialog').getByText('Smithdown Road, L15 3JL')).toBeVisible()
})

test('every action for selected photos is on a small screen, and a deleted photo can be put back', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await start(page)
  await takePhoto(page)
  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  const tile = page.getByRole('button', { name: /^Select Today/ })
  await tile.click()
  for (const name of ['Make spot', 'Add to', 'Location', 'Delete', 'Clear the selection'])
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(tile).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(tile).toBeVisible()
})

test('undoing a new spot puts its photos back; closing the last sheet leaves the page usable', async ({ page }) => {
  await start(page)
  await takePhoto(page)
  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  await page.getByRole('button', { name: /^Select Today/ }).click()
  await page.getByRole('button', { name: 'Make spot' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('heading', { name: 'Sightings' })).toBeVisible()
  await page.getByRole('button', { name: /^Open photo / }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: /^Select Today/ }).click()
  await expect(page.getByText('1 photo selected')).toBeVisible()
})

test('a report opened in the middle goes back to its spot', async ({ page }) => {
  await start(page)
  await takePhoto(page)
  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  await page.getByRole('button', { name: /^Select Today/ }).click()
  await page.getByRole('button', { name: 'Make spot' }).click()
  await page.getByRole('link', { name: 'Report 1 photo' }).click()
  await page.getByRole('link', { name: 'Next' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Photos to report' })).toBeVisible()
})

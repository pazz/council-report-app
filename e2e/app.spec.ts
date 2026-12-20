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
  await expect(page.getByText('Smithdown Road, L15 3JL')).toBeVisible()
  await page.getByLabel('Registration').fill('ab12 cde') // the one photo of the ride so far
  await takePhoto(page)
  await expect(page.getByRole('heading', { name: 'New photos (2)' })).toBeVisible()

  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Smithdown Road, L15 3JL (2)' })).toBeVisible()
  await page.getByRole('button', { name: 'Select all' }).click()
  await page.getByRole('button', { name: 'Make spot' }).click()

  await page.getByRole('button', { name: 'Report 2 photos…' }).click()
  await page.getByRole('button', { name: 'Parking in the cycle lane' }).click()
  await page.getByLabel('People walking').check()
  await expect(page.getByLabel('How and when restrictions are ignored')).toHaveValue(/I photographed 2 vehicles parked there\./)
  await expect(page.getByLabel('How and when restrictions are ignored')).toHaveValue(
    /This puts people cycling and people walking at risk\./,
  )
  await page.getByText('Spot details and councillors').click()
  await expect(page.getByLabel('Email the report to')).toHaveValue(/@liverpool\.gov\.uk/)
  await expect(page.getByLabel('Letter')).toHaveValue(/^Dear Councillor/)

  await page.getByRole('button', { name: 'Mark 2 as reported' }).click()
  await expect(page.getByText('Nothing new to report.')).toBeVisible()
  await expect(page.getByText(/^\d\d\/\d\d\/\d{4}: Parking in the cycle lane, marked as reported \(2 photos\)$/)).toBeVisible()

  // A later photo at the same place joins the spot by itself.
  await page.getByRole('link', { name: 'Capture', exact: true }).click()
  await takePhoto(page)
  await expect(page.getByRole('link', { name: 'Smithdown Road, L15 3JL' })).toBeVisible()
})

test('tapping a photo selects it; the ⓘ button opens it', async ({ page }) => {
  await start(page)
  await takePhoto(page)
  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  const tile = page.getByRole('button', { name: /^Select \d/ })
  await tile.click()
  await expect(tile).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('1 selected')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: /^Open sighting / }).click()
  await expect(page.getByRole('dialog', { name: 'Sighting' })).toBeVisible()
})

test('a photo is saved even when the GPS never answers', async ({ page }) => {
  // As on Android while Chrome's location prompt sits behind the camera: no answer at all.
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = () => {}
  })
  await start(page)
  await takePhoto(page)
  await expect(page.getByText(/Saved in [\d.]+ s\. Waiting for the GPS position…/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'New photos (1)' })).toBeVisible()
})

test('an imported still takes its time from the file name and its place from the map', async ({ page }) => {
  await start(page)
  await page.getByRole('link', { name: 'Sightings', exact: true }).click()
  await page.getByText('Import pictures').locator('input').setInputFiles(photo('2026-03-04_08-15-02.png'))
  await expect(page.getByText('Imported 1.')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Needs a location \(1\)/ })).toBeVisible()
  await page.getByRole('button', { name: 'Open sighting 4 Mar 08:15' }).click()
  await page.getByRole('button', { name: 'Set location' }).click()
  await page.locator('.map').click()
  await page.getByRole('button', { name: 'Use this location' }).click()
  await expect(page.getByRole('dialog', { name: 'Sighting' }).getByText('Smithdown Road, L15 3JL')).toBeVisible()
})

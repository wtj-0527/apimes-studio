import { expect, test } from '@playwright/test'

const fixture = '/fixtures.html?id=status-bar/apimes/ApimesLoginReminder:'

test('browser confirmation survives outside clicks until cancelled explicitly', async ({
  page
}) => {
  await page.goto(`${fixture}english`)
  const code = page.getByText('Q7FK-2M9P')
  await expect(code).toBeVisible({ timeout: 30000 })
  await page.mouse.click(600, 400)
  await expect(code).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(code).toBeHidden()
  await page.getByRole('button', { name: 'Sign in to APIMes' }).click()
  await expect(code).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(code).toBeHidden()
})

test('retrying a failed sign-in closes the popover on approval', async ({ page }) => {
  await page.goto(`${fixture}failed`)
  await expect(page.getByRole('alert')).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
})

/**
 * A grid cell outlines itself when the keyboard put focus there or it is being
 * edited, and not when a click did.
 */
import { test, expect, resetApp } from '../../fixtures/electron-app'
import type { Locator } from '@playwright/test'
import {
  addReadGroup,
  cellLocator,
  navigateToClient,
  selectRegisterType
} from '../../fixtures/helpers'

const outlineStyle = (cell: Locator): Promise<string> =>
  cell.evaluate((el) => getComputedStyle(el).outlineStyle)

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Grid cell focus outline', () => {
  test('a clicked cell holds focus and draws no outline', async ({ mainPage }) => {
    await navigateToClient(mainPage)
    await selectRegisterType(mainPage, 'Coils')
    await addReadGroup(mainPage, { address: 0, length: 10, name: 'Coils' })

    const clicked = cellLocator(mainPage, 4, 'comment')
    await clicked.click()
    await expect(clicked).toBeFocused()
    expect(await outlineStyle(clicked)).toBe('none')
  })

  test('an arrow key moves focus and the cell it reaches is outlined', async ({ mainPage }) => {
    await mainPage.keyboard.press('ArrowDown')
    const reached = cellLocator(mainPage, 5, 'comment')
    await expect(reached).toBeFocused()
    expect(await outlineStyle(reached)).toBe('solid')
  })

  test('a cell being edited is outlined after a click put it there', async ({ mainPage }) => {
    const edited = cellLocator(mainPage, 7, 'comment')
    await edited.click()
    expect(await outlineStyle(edited)).toBe('none')
    await mainPage.keyboard.press('Enter')
    await expect(edited.locator('input')).toBeFocused()
    expect(await outlineStyle(edited)).toBe('solid')
    await mainPage.keyboard.press('Escape')
  })
})

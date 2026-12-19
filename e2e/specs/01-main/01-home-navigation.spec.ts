import { test, expect, resetApp } from '../../fixtures/electron-app'
import { evaluateMain } from '../../fixtures/launch'

test.beforeAll(async ({ electronApp, mainPage }) => {
  await resetApp(electronApp, mainPage)
})

test.describe.serial('Home screen and navigation', () => {
  test('app launches with correct title', async ({ electronApp }) => {
    const title = await evaluateMain(() =>
      electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.getTitle() === 'ModKit')
          ?.getTitle()
      )
    )
    expect(title).toBe('ModKit')
  })

  test('shows Client, Server, and Split buttons', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('home-client-btn')).toBeVisible()
    await expect(mainPage.getByTestId('home-server-btn')).toBeVisible()
    await expect(mainPage.getByTestId('home-split-btn')).toBeVisible()
  })

  test('shows version and ModKit links', async ({ mainPage }) => {
    await expect(mainPage.getByTestId('home-version-link')).toBeVisible()
    await expect(mainPage.getByTestId('home-modkit-link')).toBeVisible()
  })

  test('version link points to modkit github and shows version number', async ({ mainPage }) => {
    const versionLink = mainPage.getByTestId('home-version-link')
    await expect(versionLink).toHaveAttribute('href', 'https://github.com/0lNicky/modkit')
    await expect(versionLink).toHaveAttribute('target', '_blank')
    const text = await versionLink.textContent()
    expect(text).toMatch(/\d+\.\d+\.\d+/)
  })

  test('ModKit link points to ModKit landing page', async ({ mainPage }) => {
    const modkitLink = mainPage.getByTestId('home-modkit-link')
    await expect(modkitLink).toHaveAttribute('href', 'https://0lnicky.github.io/modkit/')
    await expect(modkitLink).toHaveAttribute('target', '_blank')
  })

  test('navigate to Server view and back', async ({ mainPage }) => {
    await mainPage.getByTestId('home-server-btn').click()
    await expect(mainPage.getByTestId('section-coils')).toBeVisible()

    await mainPage.getByTestId('home-btn').click()
    await expect(mainPage.getByTestId('home-server-btn')).toBeVisible()
  })

  test('navigate to Client view and back', async ({ mainPage }) => {
    await mainPage.getByTestId('home-client-btn').click()
    await expect(mainPage.getByTestId('connect-btn')).toBeVisible()

    await mainPage.getByTestId('home-btn').click()
    await expect(mainPage.getByTestId('home-client-btn')).toBeVisible()
  })
})

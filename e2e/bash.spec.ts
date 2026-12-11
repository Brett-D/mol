import { devices, expect, test } from '@playwright/test';

/** Bachelor Bash smoke tests: the game window opens and an offline bot match actually plays. */

type Debug = {
  frames: number;
  client: { latest: { k: number } | null; me: { st: string } | null };
  link: { game: { world: { players: Map<number, { frags: number; deaths: number; kills: number }>; surv: { wave: number } | null } } };
};

test('opens from the Start menu and runs a bot deathmatch', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A shader that fails to compile (the 3D renderer injects into three's) only logs, so catch that too.
  page.on('console', (m) => m.type() === 'error' && m.text().includes('THREE') && errors.push(m.text()));
  await page.goto('/');
  await page.click('[data-mode=xp]');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.locator('.start-item', { hasText: 'Games' }).click();
  await page.locator('[data-open-game="bash"]').click();
  const win = page.locator('[data-game="bash"]');
  await expect(win.getByRole('heading', { name: 'Bachelor Bash' })).toBeVisible();
  await expect(win.getByText('Public game lobby')).toBeVisible();
  await win.getByLabel('Bots').fill('7');
  await win.getByRole('button', { name: 'Start practice' }).click();
  await expect(win.getByTestId('bash-game')).toBeVisible();
  await expect(win.getByRole('button', { name: /Click to play/ })).toBeVisible();

  // The simulation ticks, the renderer draws, and the bots get stuck in.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __bash: Debug }).__bash.client.latest?.k ?? 0), { timeout: 15_000 }).toBeGreaterThan(40);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __bash: Debug }).__bash.frames), { timeout: 15_000 }).toBeGreaterThan(30);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const w = (window as unknown as { __bash: Debug }).__bash.link.game.world;
          return [...w.players.values()].reduce((n, p) => n + p.deaths, 0);
        }),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
  await expect(win.locator('.bash-feed div').first()).toBeVisible();

  // Scoreboard on Tab.
  await win.locator('.bash-canvas').focus().catch(() => undefined);
  await page.keyboard.down('Tab');
  await expect(win.getByTestId('bash-scores')).toContainText('Free-for-all');
  await page.keyboard.up('Tab');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('plays Survival on a phone with touch controls', async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A shader that fails to compile (the 3D renderer injects into three's) only logs, so catch that too.
  page.on('console', (m) => m.type() === 'error' && m.text().includes('THREE') && errors.push(m.text()));
  await page.goto('/');
  // Signed off, Messenger mode only shows Sign On, so open the game from the XP Start menu (touch still drives it).
  await page.click('[data-mode=xp]');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.locator('.start-item', { hasText: 'Games' }).click();
  await page.locator('[data-open-game="bash"]').click();
  await page.locator('[data-win="game"] button[aria-label=Maximize]').click();
  const menu = page.locator('.bash-menu');
  await expect(menu).toBeVisible();
  await menu.getByLabel('Mode').selectOption('survival');
  await menu.getByLabel('Bot buddies').fill('3');
  await menu.getByRole('button', { name: 'Start practice' }).click();
  const game = page.getByTestId('bash-game');
  await expect(game).toBeVisible();
  await expect(game.getByRole('button', { name: 'Fire' })).toBeVisible();
  await expect(game.getByRole('button', { name: 'Jump' })).toBeVisible();
  await expect(game.locator('.bash-portrait')).toBeVisible();
  await game.getByRole('button', { name: 'Fire' }).dispatchEvent('pointerdown', { pointerId: 1 });
  await game.getByRole('button', { name: 'Fire' }).dispatchEvent('pointerup', { pointerId: 1 });
  await game.getByRole('button', { name: 'Weapons' }).click();
  await expect(page.locator('.bash-wheel')).toBeVisible();
  await page.locator('.bash-wheel button', { hasText: 'Pistol' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __bash: Debug }).__bash.link.game.world.surv?.wave ?? 0), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  await ctx.close();
});

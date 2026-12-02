import { expect, type Page, test } from '@playwright/test';

/**
 * Bachelor Bash online: two signed-on friends meet in the public game lobby and play the same
 * server-run match. Runs after mol.spec.ts, which creates the accounts.
 */
const PW = 'correct horse battery';

type Debug = {
  client: { roster: Map<number, { name: string }>; latest: { k: number; ps: number[][] } | null; me: { id: number; x: number; y: number } | null };
};
const dbg = (p: Page) => p.evaluate(() => {
  const d = (window as unknown as { __bash?: Debug }).__bash;
  if (!d) return null;
  return { names: [...d.client.roster.values()].map((r) => r.name), k: d.client.latest?.k ?? 0, me: d.client.me, ps: d.client.latest?.ps ?? [] };
});

async function signOn(page: Page, name: string) {
  await page.goto('/');
  await page.click('[data-mode=xp]');
  const so = page.locator('[data-win="signon"]');
  await so.getByLabel('Screen Name').fill(name);
  await so.getByLabel('Password', { exact: true }).fill(PW);
  await so.getByRole('button', { name: 'Sign On' }).click();
  await expect(page.locator('[data-win="buddylist"]')).toBeVisible({ timeout: 30_000 });
}

async function signOnAndJoin(page: Page, name: string) {
  await signOn(page, name);
  await page.getByRole('button', { name: 'Start' }).click();
  await page.locator('.start-item', { hasText: 'Games' }).click();
  await expect(page.locator('[data-open-game="bash"]')).toContainText('Public game lobby');
  await page.locator('[data-open-game="bash"]').click();
  await page.getByRole('button', { name: 'Join public game' }).click();
}

test('a chat room starts its own match from the Games button', async ({ browser }) => {
  const a = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const b = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const pa = await a.newPage();
  const pb = await b.newPage();
  const errors: string[] = [];
  for (const p of [pa, pb]) p.on('pageerror', (e) => errors.push(e.message));
  const openRoom = async (page: Page, name: string) => {
    await signOn(page, name);
    await page.getByRole('button', { name: 'Start' }).click();
    await page.locator('.start-item', { hasText: 'My Chats' }).click();
    await page.locator('[data-win="chats"]').getByText('Friday Night').click();
    const room = page.locator('[data-win="room"][aria-label="Chat: Friday Night"]');
    await expect(room).toBeVisible();
    return room;
  };
  const roomA = await openRoom(pa, 'Max Admin');
  await roomA.getByRole('button', { name: /Games/ }).click();
  await pa.getByRole('menuitem', { name: /Bachelor Bash/ }).hover();
  await pa.getByRole('menuitem', { name: 'Free-for-all: Rooftop Pool Party' }).click();
  // The match runs in its own server room, not the public lobby.
  await expect(pa.getByTestId('bash-lobby')).toContainText('Chat match');
  await expect(pa.getByTestId('bash-game')).toBeVisible({ timeout: 20_000 });

  const roomB = await openRoom(pb, 'Bob Dobbs');
  const card = roomB.locator('.game-card', { hasText: 'Bachelor Bash' }).last();
  await expect(card).toContainText('Free-for-all: Rooftop Pool Party');
  await card.getByRole('button', { name: 'Join' }).click();
  await expect(pb.getByTestId('bash-game')).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await dbg(pa))?.names.length, { timeout: 15_000 }).toBe(2);
  await expect.poll(async () => (await dbg(pb))?.names.length, { timeout: 15_000 }).toBe(2);
  expect(errors).toEqual([]);
  await a.close();
  await b.close();
});

test('two friends play the same public Bachelor Bash match', async ({ browser }) => {
  const a = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const b = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const pa = await a.newPage();
  const pb = await b.newPage();
  const errors: string[] = [];
  for (const p of [pa, pb]) p.on('pageerror', (e) => errors.push(e.message));

  await signOnAndJoin(pa, 'Carol');
  // The lobby says it's public and server-visible, then counts down into the round.
  await expect(pa.getByTestId('bash-lobby')).toContainText('Public game lobby');
  await expect(pa.getByTestId('bash-game')).toBeVisible({ timeout: 20_000 });

  // A friend joins the round already in progress.
  await signOnAndJoin(pb, 'Dave');
  await expect(pb.getByTestId('bash-game')).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await dbg(pa))?.names.sort().join(','), { timeout: 15_000 }).toBe('Carol,Dave');
  await expect.poll(async () => (await dbg(pb))?.names.sort().join(','), { timeout: 15_000 }).toBe('Carol,Dave');

  // Carol walks; Dave sees her move (server-authoritative snapshots, interpolated).
  const carol = (await dbg(pa))!.me!;
  const before = (await dbg(pb))!.ps.find((r) => r[0] === carol.id)!;
  await pa.getByRole('button', { name: /Click to play/ }).click();
  await pa.keyboard.down('KeyW');
  await pa.keyboard.down('KeyD');
  await pa.waitForTimeout(1200);
  await pa.keyboard.up('KeyW');
  await pa.keyboard.up('KeyD');
  await expect
    .poll(async () => {
      const r = (await dbg(pb))!.ps.find((q) => q[0] === carol.id);
      return r ? Math.hypot(r[1] - before[1], r[2] - before[2]) : 0;
    }, { timeout: 10_000 })
    .toBeGreaterThan(50);

  // Leaving takes Carol out of Dave's game.
  await pa.keyboard.press('Escape');
  await pa.getByRole('button', { name: 'Leave game' }).click();
  await expect(pa.locator('.bash-menu')).toBeVisible();
  await expect.poll(async () => (await dbg(pb))?.names.join(','), { timeout: 15_000 }).toBe('Dave');
  expect(errors).toEqual([]);
  await a.close();
  await b.close();
});

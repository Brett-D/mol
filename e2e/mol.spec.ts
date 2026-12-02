import fs from 'node:fs';
import path from 'node:path';
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';

/**
 * Full MOL walkthrough with several real browser users. Each step builds on the previous one,
 * so the tests run serially and share browser contexts.
 */
test.describe.configure({ mode: 'serial' });

const PW = 'correct horse battery';
const SECRET = 'TOPSECRET-e2e-canary';
const FILE_SECRET = 'FILE-CANARY-e2e-1234';
const dataDir = process.env.MOL_E2E_DATA!;

let browser: Browser;
let maxCtx: BrowserContext;
let bobCtx: BrowserContext;
let max: Page;
let bob: Page;
let inviteLink = '';

async function newUser(b: Browser, opts: { mobile?: boolean } = {}) {
  const ctx = await b.newContext(
    opts.mobile
      ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, acceptDownloads: true }
      : { viewport: { width: 1280, height: 860 }, acceptDownloads: true },
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  return { ctx, page };
}

const win = (p: Page, kind: string) => p.locator(`[data-win="${kind}"]`);
const roomWin = (p: Page, name: string) => p.locator(`[data-win="room"][aria-label="Chat: ${name}"]`);

async function signUp(p: Page, name: string, extra: { adminCode?: string } = {}) {
  const w = win(p, 'signup');
  await expect(w).toBeVisible();
  await w.getByLabel('Screen name').fill(name);
  await w.getByLabel('Password', { exact: true }).fill(PW);
  await w.getByLabel('Confirm password').fill(PW);
  if (extra.adminCode) await w.getByLabel(/Admin setup code/).fill(extra.adminCode);
  await w.getByRole('button', { name: 'Sign Up' }).click();
  const rc = win(p, 'recovery-code');
  await expect(rc).toBeVisible({ timeout: 30_000 });
  const code = (await rc.locator('.code-box').textContent())!;
  expect(code).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  await rc.getByLabel('I saved it').check();
  await rc.getByRole('button', { name: 'Done' }).click();
  await expect(win(p, 'buddylist')).toBeVisible();
  return code;
}

async function imWindow(p: Page) {
  const w = win(p, 'im').first();
  await expect(w).toBeVisible();
  return w;
}

async function typeAndSend(w: ReturnType<Page['locator']>, text: string) {
  const ed = w.getByRole('textbox', { name: 'Message' });
  await ed.click();
  await ed.pressSequentially(text, { delay: 5 });
  await ed.press('Enter');
}

test.beforeAll(async ({ browser: b }) => {
  browser = b;
  ({ ctx: maxCtx, page: max } = await newUser(b));
  ({ ctx: bobCtx, page: bob } = await newUser(b));
});

test.afterAll(async () => {
  await maxCtx?.close();
  await bobCtx?.close();
});

test('first visit asks for a mode and remembers it', async () => {
  await max.goto('/');
  await expect(max.getByRole('heading', { name: 'Welcome to MOL' })).toBeVisible();
  await max.click('[data-mode=xp]');
  await expect(win(max, 'signon')).toBeVisible();
  await expect(max.locator('.taskbar')).toBeVisible();
  await max.reload();
  await expect(max.getByRole('heading', { name: 'Welcome to MOL' })).toHaveCount(0);
  await expect(win(max, 'signon')).toBeVisible();
});

test('the first admin signs up with the setup code and creates an invite', async () => {
  await win(max, 'signon').getByRole('button', { name: 'Get a Screen Name' }).click();
  await signUp(max, 'Max Admin', { adminCode: 'e2e-admin' });
  await max.getByRole('button', { name: 'Start' }).click();
  await max.getByRole('button', { name: 'MOL Admin' }).click();
  const admin = win(max, 'admin');
  await admin.getByRole('button', { name: 'Invites' }).click();
  await admin.getByRole('spinbutton').first().fill('5');
  await admin.getByRole('button', { name: 'Create' }).click();
  await expect(admin.locator('.ok')).toContainText('Invite link copied');
  const msg = await admin.locator('.ok').textContent();
  inviteLink = msg!.match(/https?:\/\/\S+/)![0];
  expect(inviteLink).toContain('?invite=');
  await admin.locator('button.btn', { hasText: 'Close' }).click();
});

test('a friend joins with the invite link and appears on the buddy list', async () => {
  await bob.goto(inviteLink);
  await bob.click('[data-mode=xp]');
  await signUp(bob, 'Bob Dobbs');
  await expect(win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"]')).toBeVisible();
  await expect(win(bob, 'buddylist').locator('[data-buddy="Max Admin"]')).toBeVisible();
});

test('new members join the MOL Lounge automatically', async () => {
  const lounge = roomWin(bob, 'MOL Lounge');
  await expect(lounge).toBeVisible({ timeout: 20_000 });
  await expect(lounge.locator('.transcript')).toContainText('Welcome to the MOL Lounge');
  await lounge.getByLabel('Close').click();
});

test('IMs are delivered, with smileys, typing indicators and sounds of a door', async () => {
  await win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"]').dblclick();
  const maxIm = await imWindow(max);
  await expect(max.locator('.xp-window[data-win=im] .xp-title')).toContainText('Max Admin : Bob Dobbs - Instant Message');
  await typeAndSend(maxIm, `hey bob ${SECRET} :-)`);

  const bobIm = await imWindow(bob);
  await expect(bobIm.locator('.transcript')).toContainText(`hey bob ${SECRET}`);
  await expect(bobIm.locator('.transcript img.smiley')).toHaveCount(1);

  const ed = bobIm.getByRole('textbox', { name: 'Message' });
  await ed.click();
  await ed.pressSequentially('typing a reply', { delay: 10 });
  await expect(maxIm.locator('.typing-line')).toContainText('Bob Dobbs is typing');
  await ed.press('Enter');
  await expect(maxIm.locator('.transcript')).toContainText('typing a reply');
  await expect(maxIm.locator('.typing-line')).not.toContainText('typing', { timeout: 10_000 });
});

test('cancelling the file picker never leaves windows stuck', async () => {
  const im = await imWindow(max);
  const chooser = max.waitForEvent('filechooser');
  await im.getByTitle('Send a picture').click();
  await chooser;
  // The picker was cancelled: browsers fire "cancel" on the input and never a mouse-up for the page.
  await im.locator('input[type=file][accept="image/*"]').dispatchEvent('cancel');
  await expect(im.getByRole('textbox', { name: 'Message' })).toBeFocused();

  // Simulate a press whose release was swallowed by a native dialog.
  const title = im.locator('.xp-title');
  const tb = (await title.boundingBox())!;
  await title.evaluate((el, p) => {
    el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 99, button: 0, buttons: 1, clientX: p.x, clientY: p.y, bubbles: true }));
  }, { x: tb.x + 100, y: tb.y + 12 });
  await max.evaluate(() => window.dispatchEvent(new Event('blur')));
  const before = (await title.boundingBox())!;
  await max.mouse.move(before.x + 150, before.y + 10);
  await max.mouse.move(before.x + 250, before.y + 120, { steps: 4 });
  const after = (await title.boundingBox())!;
  expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeLessThan(2);

  const bl = win(max, 'buddylist');
  await bl.locator('.xp-title').click({ position: { x: 60, y: 12 } });
  await expect(max.locator('.xp-window[data-win=buddylist]')).not.toHaveClass(/inactive/);
  await title.click({ position: { x: 200, y: 12 } });
  await expect(max.locator('.xp-window[data-win=im]')).not.toHaveClass(/inactive/);
  await im.getByRole('textbox', { name: 'Message' }).click();
  await im.getByRole('textbox', { name: 'Message' }).pressSequentially('still works');
  await expect(im.getByRole('textbox', { name: 'Message' })).toContainText('still works');
  await im.getByRole('textbox', { name: 'Message' }).fill('');
});

test('buddy icon picker: popular page, batch upload with captions, private by default', async () => {
  await max.getByRole('button', { name: 'Start' }).click();
  await max.getByRole('button', { name: 'Profile & Buddy Icon' }).click();
  const prof = win(max, 'profile');
  await prof.getByRole('button', { name: 'Buddy Icon' }).click();
  await expect(prof.getByRole('heading', { name: 'Most Popular Buddy Icons' })).toBeVisible();
  const allRow = prof.locator('[data-section="All Buddy Icons"] .bi-caption');
  await expect(allRow.first()).toHaveText('Paintball Buddy');
  await expect(allRow.nth(5)).toHaveText('Punk Band');

  await prof.getByRole('button', { name: 'Batch upload...' }).click();
  const icon = (n: string) => fs.readFileSync(path.resolve(`packages/web/public/buddyicons/${n}.gif`));
  await prof.locator('input[data-batch=files]').setInputFiles([
    { name: 'Surf Buddy.gif', mimeType: 'image/gif', buffer: icon('duck') },
    { name: 'Night_Owl.gif', mimeType: 'image/gif', buffer: icon('moon') },
    { name: 'copy of duck.gif', mimeType: 'image/gif', buffer: icon('duck') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') },
  ]);
  await expect(prof.locator('.batch-item')).toHaveCount(2);
  await expect(prof.locator('.batch-skipped summary')).toContainText('2 files skipped');
  await expect(prof.getByLabel('Caption for Surf Buddy.gif')).toHaveValue('Surf Buddy');
  await expect(prof.getByLabel('Caption for Night_Owl.gif')).toHaveValue('Night Owl');
  await prof.getByLabel('Caption for Night_Owl.gif').fill('Hoot Hoot');
  await prof.getByRole('button', { name: 'Upload 2 icons' }).click();
  await expect(prof.locator('[data-batch-result]')).toContainText('Uploaded 2');
  await expect(prof.locator('[data-section="My Icons"] .bi-caption')).toHaveText(['Hoot Hoot', 'Surf Buddy']);
  await prof.locator('[data-section="My Icons"] .bi-tile').first().click();
  await expect(prof.locator('.ok').last()).toContainText('Hoot Hoot');
  await prof.locator('button.btn', { hasText: 'Close' }).last().click();

  // "Only me" icons don't show up for friends.
  const items = await bob.evaluate(async () => (await (await fetch('/api/library?kind=icon')).json()).map((i: { name: string }) => i.name));
  expect(items).not.toContain('Hoot Hoot');
});

test('a second device sees the full encrypted history', async () => {
  const { ctx, page } = await newUser(browser);
  await page.goto('/');
  await page.click('[data-mode=xp]');
  const so = win(page, 'signon');
  await so.getByLabel('Screen Name').fill('max admin');
  await so.getByLabel('Password', { exact: true }).fill(PW);
  await so.getByRole('button', { name: 'Sign On' }).click();
  await expect(win(page, 'buddylist')).toBeVisible({ timeout: 30_000 });
  await win(page, 'buddylist').locator('[data-buddy="Bob Dobbs"]').dblclick();
  const im = await imWindow(page);
  await expect(im.locator('.transcript')).toContainText(`hey bob ${SECRET}`);
  await expect(im.locator('.transcript')).toContainText('typing a reply');
  await ctx.close();
});

test('encrypted files and pictures arrive intact', async () => {
  const maxIm = await imWindow(max);
  await maxIm.locator('input[type=file]:not([accept])').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(`hello file ${FILE_SECRET}\n`.repeat(50)),
  });
  const bobIm = await imWindow(bob);
  const card = bobIm.locator('.file-card', { hasText: 'notes.txt' });
  await expect(card).toBeVisible({ timeout: 30_000 });
  const dl = bob.waitForEvent('download');
  await card.getByRole('button', { name: 'Save' }).click();
  const file = await dl;
  const text = fs.readFileSync((await file.path())!, 'utf8');
  expect(text.startsWith(`hello file ${FILE_SECRET}`)).toBe(true);
  expect(text.length).toBe(`hello file ${FILE_SECRET}\n`.length * 50);

  const png = fs.readFileSync(path.resolve('packages/web/public/buddyicons/frog.gif'));
  await maxIm.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'frog.gif', mimeType: 'image/gif', buffer: png });
  await expect(bobIm.locator('.file-card', { hasText: 'frog.gif' }).locator('img.thumb')).toBeVisible({ timeout: 30_000 });
});

test('away messages send one auto-response', async () => {
  await bob.getByRole('button', { name: 'Away' }).click();
  const away = win(bob, 'away');
  await away.locator('textarea').fill('Gone fishing, %n!');
  await away.getByRole('button', { name: "I'm Away" }).click();
  await expect(win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"]')).toContainText('away');
  const maxIm = await imWindow(max);
  await typeAndSend(maxIm, 'you there?');
  await expect(maxIm.locator('.transcript')).toContainText('Bob Dobbs <AUTO-RESPONSE>');
  await expect(maxIm.locator('.transcript')).toContainText('Gone fishing, Max Admin!');
  await typeAndSend(maxIm, 'hello?');
  await expect(maxIm.locator('.line', { hasText: 'hello?' })).toBeVisible();
  await expect(maxIm.locator('.transcript').getByText('<AUTO-RESPONSE>')).toHaveCount(1);
  await win(bob, 'buddylist').getByRole('button', { name: 'Away' }).click();
  await win(bob, 'away').getByRole('button', { name: "I'm Back" }).click();
});

test('chat rooms give late joiners the full history', async () => {
  await win(max, 'buddylist').getByRole('button', { name: 'Chat', exact: true }).click();
  const nr = win(max, 'newroom');
  await nr.getByLabel('Chat room name').fill('Friday Night');
  await nr.getByRole('button', { name: 'Create' }).click();
  const inv = win(max, 'invite');
  await inv.getByRole('checkbox').first().check();
  await inv.getByRole('button', { name: 'Send Invite' }).click();
  const room = roomWin(max, 'Friday Night');
  await typeAndSend(room, 'room message one');

  const invIn = win(bob, 'invite-in');
  await expect(invIn).toContainText('Friday Night');
  await invIn.getByRole('button', { name: 'Accept' }).click();
  const bobRoom = roomWin(bob, 'Friday Night');
  await expect(bobRoom.locator('.transcript')).toContainText('room message one');
  await typeAndSend(bobRoom, 'bob was here');
  await expect(room.locator('.transcript')).toContainText('bob was here');

  // A third friend joins later and still reads everything.
  const { ctx, page: carol } = await newUser(browser);
  await carol.goto(inviteLink);
  await carol.click('[data-mode=xp]');
  await signUp(carol, 'Carol');
  await room.getByRole('button', { name: 'Invite...' }).click();
  const inv2 = win(max, 'invite');
  await inv2.locator('label', { hasText: 'Carol' }).getByRole('checkbox').check();
  await inv2.getByRole('button', { name: 'Send Invite' }).click();
  await win(carol, 'invite-in').getByRole('button', { name: 'Accept' }).click();
  const carolRoom = roomWin(carol, 'Friday Night');
  await expect(carolRoom.locator('.transcript')).toContainText('room message one');
  await expect(carolRoom.locator('.transcript')).toContainText('bob was here');
  await expect(room.locator('.room-people')).toContainText('Carol');

  carol.once('dialog', (d) => void d.accept());
  await carolRoom.getByRole('button', { name: 'Leave' }).click();
  await expect(room.locator('.transcript')).toContainText('Carol has left the room');
  await typeAndSend(room, 'after carol left');
  await expect(bobRoom.locator('.transcript')).toContainText('after carol left');
  await ctx.close();
});

test('a share link brings a brand-new friend straight into the room', async () => {
  const room = roomWin(max, 'Friday Night');
  await room.getByRole('button', { name: 'Invite link...' }).click();
  const lw = win(max, 'roomlink');
  await lw.getByRole('button', { name: 'Create link' }).click();
  const url = await lw.locator('[data-link]').getAttribute('data-link');
  expect(url).toMatch(/\?room=[\w-]+#[\w-]+$/);
  await expect(room.locator('.transcript')).toContainText('You made an invite link');
  await lw.locator('button.btn', { hasText: 'Close' }).click();

  const { ctx, page: dave } = await newUser(browser);
  await dave.goto(url!);
  await dave.click('[data-mode=xp]');
  await expect(win(dave, 'signup')).toContainText('Friday Night');
  await signUp(dave, 'Dave');
  const daveRoom = roomWin(dave, 'Friday Night');
  await expect(daveRoom).toBeVisible({ timeout: 20_000 });
  await expect(daveRoom.locator('.transcript')).toContainText('room message one');
  await expect(daveRoom.locator('.transcript')).toContainText('after carol left');
  await expect(room.locator('.room-people')).toContainText('Dave');
  await ctx.close();
});

let xpChatNames: string[] = [];
test('Windows XP mode lists every chat in the Buddy List Chats tab', async () => {
  const bl = win(bob, 'buddylist');
  await bl.getByRole('button', { name: /^Chats/ }).click();
  const rows = bl.locator('[data-conv]');
  await expect(rows.filter({ hasText: 'Friday Night' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'MOL Lounge' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'Max Admin' })).toHaveCount(1);
  xpChatNames = (await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-conv') ?? ''))).sort();
  await rows.filter({ hasText: 'Friday Night' }).click();
  await expect(roomWin(bob, 'Friday Night')).toBeVisible();
  await bl.getByRole('button', { name: 'Online' }).click();
});

test('warn and block work like the classic service', async () => {
  await bob.locator('.task-btn', { hasText: 'Instant Message' }).click();
  await max.locator('.task-btn', { hasText: 'Instant Message' }).click();
  const bobIm = await imWindow(bob);
  await bobIm.getByRole('button', { name: /Warn/ }).click();
  await bob.getByRole('menuitem', { name: 'Warn Max Admin', exact: true }).click();
  const alert = max.locator('[data-win=alert]');
  await expect(alert).toContainText('You have been warned by Bob Dobbs');
  await expect(alert).toContainText('10%');
  await alert.getByRole('button', { name: 'OK' }).click();
  await expect(max.locator('.xp-window[data-win=im] .menubar')).toContainText("Max Admin's Warning Level: 10%");

  bob.once('dialog', (d) => void d.accept());
  await bobIm.getByRole('button', { name: /Block/ }).click();
  await expect(win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"]')).toHaveCount(0);
  const maxIm = await imWindow(max);
  await typeAndSend(maxIm, 'are you ignoring me');
  await expect(maxIm.locator('.failed')).toContainText('not available');
  await bobIm.getByRole('button', { name: 'Unblock' }).click();
  await expect(win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"]')).toBeVisible();
});

test('buddy icons are big and crisp in Windows XP mode', async ({}, testInfo) => {
  const maxIm = await imWindow(max);
  await maxIm.click({ position: { x: 200, y: 10 } });
  const pane = maxIm.locator('.icon-pane img').first();
  await expect(pane).toHaveCSS('width', '96px');
  await expect(pane).toHaveCSS('height', '96px');
  await expect(pane).toHaveCSS('image-rendering', 'pixelated');
  await expect(win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"] .bi')).toHaveCSS('width', '48px');
  await max.screenshot({ path: testInfo.outputPath('xp-im-and-buddy-list.png') });
  await testInfo.attach('xp-im-and-buddy-list', { path: testInfo.outputPath('xp-im-and-buddy-list.png'), contentType: 'image/png' });
});

test('My Uploads switches an upload between private and shared', async () => {
  await max.getByRole('button', { name: 'Start' }).click();
  await max.getByRole('button', { name: /My Uploads/ }).click();
  const up = win(max, 'uploads');
  const first = up.locator('[data-upload]').filter({ has: max.locator('.vis.private') }).first();
  const name = (await first.getAttribute('data-upload'))!;
  const row = up.locator(`[data-upload="${name}"]`).first();
  await expect(row.locator('.vis')).toHaveText('Only me');
  max.once('dialog', (d) => {
    expect(d.message()).toContain('Everyone on MOL can see and use this.');
    void d.accept();
  });
  await row.getByRole('button', { name: 'Share' }).click();
  await expect(row.locator('.vis')).toHaveText('Everyone');
  max.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Make private' }).click();
  await expect(row.locator('.vis')).toHaveText('Only me');
  await up.getByLabel('Close').click();
});

test('the admin sets a server default sound that people can override', async () => {
  await max.getByRole('button', { name: 'Start' }).click();
  await max.getByRole('button', { name: 'MOL Admin' }).click();
  const admin = win(max, 'admin');
  await admin.getByRole('button', { name: 'Sounds' }).click();
  const row = admin.locator('[data-slot="door-open"]');
  const chooser = max.waitForEvent('filechooser');
  await row.getByRole('button', { name: 'Upload...' }).click();
  await (await chooser).setFiles(path.join(process.cwd(), 'packages/web/public/sounds/moo.mp3'));
  await expect(row).toContainText('moo');

  await bob.getByRole('button', { name: 'Start' }).click();
  await bob.getByRole('button', { name: 'Preferences' }).click();
  const prefs = win(bob, 'prefs');
  await prefs.getByRole('button', { name: 'Sounds' }).click();
  const pick = prefs.getByLabel('Sound for Buddy signs on (door opens)');
  await expect(pick.locator('option').first()).toHaveText('Server default (moo)');

  await row.getByRole('button', { name: 'Reset to built-in' }).click();
  await expect(pick.locator('option').first()).toHaveText('MOL default');
  await prefs.getByLabel('Close').click();
  await admin.locator('button.btn', { hasText: 'Close' }).click();
});
test('right-click menus and the shared desktop wallpaper', async () => {
  const menu = (p: Page) => p.locator('.ctx-menu');
  await max.locator('.desktop').click({ button: 'right', position: { x: 40, y: 650 } });
  await expect(menu(max).getByRole('menuitem', { name: 'Arrange Icons by Name' })).toBeVisible();
  await menu(max).getByRole('menuitem', { name: 'New' }).hover();
  await expect(menu(max).getByRole('menuitem', { name: 'Chat Room...' })).toBeVisible();
  await menu(max).getByRole('menuitem', { name: 'Properties' }).click();
  const disp = win(max, 'display');
  await expect(disp).toBeVisible();
  await disp.getByLabel('Background', { exact: true }).selectOption('builtin:night');
  await disp.getByRole('button', { name: 'Apply' }).click();
  await expect(disp).toContainText('Everyone on MOL now sees this wallpaper.');
  await expect(bob.locator('.desktop')).toHaveCSS('background-image', /night\.svg/);
  await expect(bob.locator('.wall-toast')).toContainText('Max Admin changed the wallpaper.');
  await bob.locator('.wall-toast').getByRole('button', { name: '👎' }).click();
  await expect(bob.locator('.desktop')).toHaveCSS('background-image', /night\.svg/);
  await disp.getByRole('button', { name: 'Cancel' }).click();

  await bob.locator('.desktop').click({ button: 'right', position: { x: 40, y: 650 } });
  await menu(bob).getByRole('menuitem', { name: 'Properties' }).click();
  const bd = win(bob, 'display');
  await expect(bd).toContainText(/1 of \d votes/);
  await bd.getByLabel('Background', { exact: true }).selectOption('builtin:ocean');
  await bd.getByRole('button', { name: 'Apply' }).click();
  await expect(max.locator('.desktop')).toHaveCSS('background-image', /ocean\.svg/);
  await bd.getByLabel('Background', { exact: true }).selectOption('builtin:dunes');
  await bd.getByRole('button', { name: 'Apply' }).click();
  await expect(bd).toContainText('You changed the wallpaper recently');
  await expect(max.locator('.wall-toast')).toContainText('Bob Dobbs changed the wallpaper.');
  await max.locator('.wall-toast').getByRole('button', { name: 'Undo' }).click();
  await expect(bob.locator('.desktop')).toHaveCSS('background-image', /night\.svg/);
  await bd.getByRole('button', { name: 'History' }).click();
  await expect(bd.locator('.wall-history tbody tr')).toHaveCount(3);

  await max.getByRole('button', { name: 'Start' }).click();
  await max.getByRole('button', { name: 'MOL Admin' }).click();
  const admin = win(max, 'admin');
  await admin.getByRole('button', { name: 'Wallpaper' }).click();
  await admin.getByLabel(/Lock the wallpaper/).check();
  await bd.getByRole('button', { name: 'Desktop' }).click();
  await expect(bd.locator('.locked-note')).toContainText('Locked by admin');
  await admin.getByLabel(/Lock the wallpaper/).uncheck();
  await expect(bd.locator('.locked-note')).toHaveCount(0);
  await admin.locator('button.btn', { hasText: 'Close' }).click();

  await bob.locator('.task-btn', { hasText: 'Display Properties' }).click({ button: 'right' });
  await menu(bob).getByRole('menuitem', { name: 'Close' }).click();
  await expect(bd).toHaveCount(0);

  await win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"]').click({ button: 'right' });
  await expect(menu(max).getByRole('menuitem', { name: 'Send File...' })).toBeVisible();
  await expect(menu(max).getByRole('menuitem', { name: 'Warn', exact: true })).toBeVisible();
  await max.keyboard.press('Escape');

  await max.locator('[data-desk="readme"]').click({ button: 'right' });
  await menu(max).getByRole('menuitem', { name: 'Rename' }).click();
  await max.getByLabel('Rename').fill('My Notes');
  await max.getByLabel('Rename').press('Enter');
  await expect(max.locator('[data-desk="readme"]')).toContainText('My Notes');
});

test('MOL Messenger mode is touch friendly and can switch back', async ({}, testInfo) => {
  const { ctx, page } = await newUser(browser, { mobile: true });
  await page.goto('/');
  await expect(page.locator('[data-mode=messenger] .tag')).toContainText('Recommended');
  await page.tap('[data-mode=messenger]');
  await page.getByLabel('Screen Name').fill('Bob Dobbs');
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign On' }).tap();
  await expect(page.locator('.ph-tabs')).toBeVisible({ timeout: 30_000 });

  const row = page.locator('[data-buddy="Max Admin"]');
  await expect(row.locator('.bi')).toHaveCSS('width', '48px');
  await page.screenshot({ path: testInfo.outputPath('phone-buddy-list.png') });
  await testInfo.attach('phone-buddy-list', { path: testInfo.outputPath('phone-buddy-list.png'), contentType: 'image/png' });
  const box = (await row.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await row.tap();
  await expect(page.locator('.ph-bar')).toContainText('Max Admin');
  await expect(page.locator('.transcript')).toContainText(`hey bob ${SECRET}`);
  const ed = page.getByRole('textbox', { name: 'Message' });
  await ed.tap();
  await ed.pressSequentially('sent from my phone', { delay: 5 });
  await page.getByRole('button', { name: 'Send' }).tap();
  await expect((await imWindow(max)).locator('.transcript')).toContainText('sent from my phone');

  await expect(page.locator('.transcript .msg-icon').first()).toHaveCSS('width', '40px');
  await expect(page.locator('.ph-bar .title img')).toHaveCSS('width', '48px');
  await page.screenshot({ path: testInfo.outputPath('phone-im.png') });
  await testInfo.attach('phone-im', { path: testInfo.outputPath('phone-im.png'), contentType: 'image/png' });
  await page.getByRole('button', { name: 'Back' }).tap();
  await page.getByRole('button', { name: /Chats/ }).tap();
  await expect(page.locator('[data-conv="Friday Night"]')).toBeVisible();
  const phoneNames = (await page.locator('[data-conv]').evaluateAll((els) => els.map((e) => e.getAttribute('data-conv') ?? ''))).sort();
  expect(phoneNames).toEqual(xpChatNames);
  await page.locator('[data-conv="Friday Night"]').tap();
  await expect(page.locator('.room-strip-person')).toHaveCount(3);
  await page.getByRole('button', { name: 'Back' }).tap();
  await page.getByRole('button', { name: 'Me' }).tap();
  await page.getByRole('button', { name: 'Switch to Windows XP desktop' }).tap();
  await expect(page.locator('.taskbar')).toBeVisible();
  await page.reload();
  await expect(page.locator('.taskbar')).toBeVisible();
  await ctx.close();
});

test('people can change their display name and everyone sees it live', async () => {
  await bob.getByRole('button', { name: 'Start' }).click();
  await bob.getByRole('button', { name: /Profile & Buddy Icon/ }).click();
  const prof = win(bob, 'profile');
  await prof.getByLabel('Display name').fill('Bobby D');
  await prof.getByRole('button', { name: 'Save' }).first().click();
  await expect(prof).toContainText('Everyone now sees your new name.');
  await expect(bob.locator('.xp-window[data-win=buddylist] .xp-title')).toContainText("Bobby D's Buddy List");

  const row = win(max, 'buddylist').locator('[data-buddy="Bob Dobbs"]');
  await expect(row).toContainText('Bobby D');
  await expect(row).toHaveAttribute('title', 'Bobby D (Bob Dobbs)');
  await row.click({ button: 'right' });
  await max.locator('.ctx-menu').getByRole('menuitem', { name: 'Get Info' }).click();
  const info = max.locator('[data-win=info]').last();
  await expect(info.locator('.screen-name')).toContainText('Bob Dobbs');

  await prof.getByLabel('Display name').fill('Max Admin');
  await prof.getByRole('button', { name: 'Save' }).first().click();
  await expect(prof).toContainText(/changed your name recently|already uses that name/);
});

test('the server never stored any plaintext', async () => {
  const hits: string[] = [];
  const scan = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) scan(p);
      else {
        const buf = fs.readFileSync(p);
        for (const marker of [SECRET, FILE_SECRET, 'room message one', 'Gone fishing', 'sent from my phone', 'Welcome to the MOL Lounge']) {
          if (buf.includes(Buffer.from(marker))) hits.push(`${f.name}: ${marker}`);
        }
      }
    }
  };
  scan(dataDir);
  expect(hits).toEqual([]);
  // The away message is intentionally plaintext (shared with everyone), but only kept in memory.
});

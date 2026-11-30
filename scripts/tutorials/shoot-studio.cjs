// Sharp tutorial screenshots: 1280x720 at 2x (2560x1440), in the signed-in Edge profile from login.cjs.
// usage: node shoot.cjs <group ...>   groups: start project voice editor publish list record avatars
const { chromium } = require(process.env.PW);
const path = require('path');
const OUT = process.env.OUT;
const BASE = 'https://ventaiq.ai/dashboard/social/studio';
const P = 'ef6435a4-d8c5-4a3a-bb48-9f7cd33200f0'; // the Kiran demo video
const P_UNRENDERED = 'de99c5be-887d-40fb-81b4-cd13d881877e';
const P_RECORD = '717cc90b-a204-43d4-a7fa-b82a677a5f89';

const groups = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const ctx = await chromium.launchPersistentContext(process.env.PROFILE, {
    channel: 'msedge',
    headless: true,
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 2,
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  // Work in the Stone eXpert organization (the demo video and its products live there).
  await page.goto('https://ventaiq.ai/dashboard');
  await page.evaluate(() => localStorage.setItem('organizationId', 'e062021f-560c-4bf0-84c8-b45d1fb07cba'));

  const shot = async (name) => {
    await page.mouse.move(1270, 700);
    await sleep(700);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    console.log('shot', name);
  };
  const tryStep = async (name, fn) => {
    try { await fn(); } catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); }
  };
  const open = async (url, text) => {
    await page.goto(url);
    await page.getByText(text, { exact: false }).first().waitFor({ timeout: 60000 });
    await sleep(2500);
  };
  const side = () => page.locator('[data-testid=studio-side-panel]');
  const sideTab = async (label) => {
    await side().locator('label, button').filter({ hasText: new RegExp('^' + label + '$') }).first().click();
    await sleep(900);
  };
  const fullWidth = async () => {
    const b = page.getByRole('button', { name: 'Full width' });
    if (await b.count()) { await b.first().click(); await sleep(1200); }
  };
  const stepper = async (label) => {
    await page.getByRole('tab', { name: new RegExp('^(\\d+\\s*)?' + label + '$') }).filter({ visible: true }).first().click();
    await sleep(2000);
  };
  const toolbarTop = async () => {
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim() === 'Preview render');
      b?.scrollIntoView({ block: 'start' });
    });
    await page.mouse.wheel(0, -60);
    await sleep(600);
  };
  const more = async (item) => {
    const direct = page.getByRole('tab', { name: item, exact: true }).filter({ visible: true });
    if (await direct.count()) { await direct.first().click(); await sleep(1000); return; }
    await page.getByRole('button', { name: 'More', exact: true }).filter({ visible: true }).first().click();
    await sleep(500);
    await page.getByRole('menuitem', { name: item }).click();
    await sleep(1000);
  };
  const panelTo = async (text) => {
    await page.getByText(text, { exact: false }).first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await sleep(500);
  };
  const playheadTo = async (seconds) => {
    await page.getByRole('button', { name: 'Go to start' }).click();
    await sleep(300);
    for (let i = 0; i < seconds; i++) { await page.keyboard.press('Shift+ArrowRight'); await sleep(120); }
    await sleep(800);
  };
  const openSteps = async (id) => {
    await open(`${BASE}/${id}`, 'Video director');
    await sideTab('Steps');
    await fullWidth();
  };

  if (groups.includes('start')) {
    await open(BASE, 'What video do you want?');
    await shot('k1_start');
    await tryStep('mention', async () => {
      const box = page.getByPlaceholder(/For example/);
      await box.click();
      await box.pressSequentially('20 second reel showing @Statu', { delay: 70 });
      await page.getByText('Statuario (Italian Marble - Block 8/1687)').first().waitFor({ timeout: 20000 });
      await sleep(1200);
      await shot('k1_mention');
      await page.getByText('Statuario (Italian Marble - Block 8/1687)').first().click();
      await box.pressSequentially(' in a bright living room, Hindi voice, end with our WhatsApp number', { delay: 15 });
      await sleep(1000);
      await shot('k1_brief');
    });
    await tryStep('who', async () => {
      await page.mouse.wheel(0, 190);
      await sleep(500);
      await page.getByRole('button', { name: /Me on camera/ }).first().click();
      await sleep(900);
      await shot('k1_who');
      await page.getByRole('menuitem', { name: /No one, just voice/ }).click();
      await sleep(500);
      await page.getByRole('button', { name: /More options/ }).click();
      await sleep(1200);
      await shot('k1_options');
    });
  }

  if (groups.includes('project')) {
    await open(`${BASE}/${P}`, 'Video director');
    await tryStep('chat', async () => {
      await page.getByText('20 second reel showing').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await sleep(800);
      await shot('k1_chat');
      await page.getByText('Wonderful, the take is rolling').first().evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await sleep(800);
      await shot('k1_rolling');
    });
    await tryStep('script', async () => { await sideTab('Script'); await shot('k2_script'); });
    await tryStep('ask', async () => {
      await side().getByRole('button', { name: /Line 2/ }).first().click();
      await sleep(1500);
      await shot('k2_ask');
      await page.keyboard.press('Escape');
      await sleep(500);
    });
    await tryStep('scenes', async () => { await sideTab('Scenes'); await shot('k2_scenes'); });
  }

  if (groups.includes('voice')) {
    await openSteps(P);
    await tryStep('voice', async () => { await stepper('Voice'); await page.evaluate(() => window.scrollTo(0, 0)); await shot('k2_voice'); });
  }

  if (groups.includes('editor') || groups.includes('editor2')) {
    await openSteps(P);
    await stepper('Edit');
    await page.getByRole('button', { name: 'Preview render' }).waitFor({ timeout: 30000 });
    await sleep(2500);
    await tryStep('edit', async () => { await playheadTo(2); await page.evaluate(() => window.scrollTo(0, 0)); await sleep(1500); await shot('k3_edit'); });
    await tryStep('preview', async () => { await playheadTo(6); await toolbarTop(); await shot('k3_preview'); });
    await tryStep('timeline', async () => {
      await page.getByText('Your clip', { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await sleep(800);
      await shot('k3_timeline');
    });
    await tryStep('transition', async () => {
      await page.getByText(/^Clip 2 ·/).filter({ visible: true }).first().click({ force: true });
      await sleep(800);
      await panelTo('Transition into this clip');
      await toolbarTop();
      await shot('k4_transition');
    });
    await tryStep('more', async () => {
      await page.getByRole('button', { name: /^More$/ }).click();
      await sleep(700);
      await shot('k4_more');
      await page.getByRole('menuitem', { name: 'Effects' }).click();
      await sleep(1000);
      await panelTo('Transition at every cut');
      await toolbarTop();
      await shot('k4_fx_top');
      await panelTo('Effects on the whole video');
      await toolbarTop();
      await shot('k4_looks');
    });
    await tryStep('cards', async () => {
      await more('Cards');
      await toolbarTop();
      await shot('k5_cards');
      await playheadTo(6);
      await page.getByText(/^Sticker$/).last().click().catch(() => {});
      await sleep(800);
      await toolbarTop();
      await shot('k5_sticker');
    });
    await tryStep('captions', async () => {
      await more('Captions');
      await panelTo('Caption style');
      await toolbarTop();
      await shot('k5_captions');
      await page.getByRole('button', { name: /Browse all 220 styles/ }).click();
      await sleep(4000);
      await shot('k5_styles');
      await page.keyboard.press('Escape');
      await sleep(600);
    });
    await tryStep('audio', async () => {
      await more('Audio');
      await panelTo('Remove background noise');
      await toolbarTop();
      await shot('k6_audio');
      await page.getByText(/^Custom$/).first().click();
      await sleep(900);
      await shot('k6_voice');
      await panelTo('Loudness');
      await toolbarTop();
      await shot('k6_music');
    });
  }

  if (groups.includes('publish')) {
    await openSteps(P);
    await stepper('Publish');
    await tryStep('done', async () => {
      await page.getByText('Final video').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.mouse.wheel(0, -40);
      await sleep(2500);
      await shot('k7_done');
      await page.getByText('Send to posts and Status').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await sleep(800);
      await shot('k7_send');
    });
    await tryStep('rendering', async () => {
      await page.getByRole('button', { name: /Render again/ }).click();
      await sleep(4000);
      await page.evaluate(() => window.scrollTo(0, 0));
      await sleep(600);
      await shot('k7_rendering');
      await page.getByRole('button', { name: 'Show the chat' }).click();
      await sleep(1500);
      await shot('k1_working');
    });
    await tryStep('publish', async () => {
      await openSteps(P_UNRENDERED);
      await stepper('Publish');
      await page.evaluate(() => window.scrollTo(0, 0));
      await sleep(800);
      await shot('k7_publish');
    });
  }

  if (groups.includes('list')) {
    await open(BASE, 'What video do you want?');
    await tryStep('list', async () => {
      await page.getByText(/^All \(\d+\)$/).first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.mouse.wheel(0, -90);
      await sleep(1500);
      await shot('k7_list');
      const card = page.locator('.mantine-Card-root').filter({ hasText: 'QA test: 20 second reel' }).first();
      await card.getByRole('button', { name: 'More actions' }).click();
      await sleep(800);
      await shot('k7_delete');
      await page.keyboard.press('Escape');
    });
  }

  if (groups.includes('record')) {
    await openSteps(P_RECORD);
    await tryStep('record', async () => {
      await page.getByText('Record yourself').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.mouse.wheel(0, -40);
      await sleep(1500);
      await shot('k8_record');
      await page.getByText('Teleprompter settings').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await sleep(800);
      await shot('k8_prompter');
      await page.getByText('Upload a file instead').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await sleep(800);
      await shot('k8_upload');
    });
  }

  if (groups.includes('avatars')) {
    await open(`${BASE}?tab=avatars`, 'My avatars');
    await tryStep('avatars', async () => {
      await page.getByRole('tab', { name: /My avatars/ }).click().catch(() => {});
      await page.getByRole('button', { name: /Add an avatar/ }).waitFor({ timeout: 20000 });
      await sleep(1500);
      await shot('k9_avatars');
      await page.getByRole('button', { name: /Add an avatar/ }).click();
      await sleep(1200);
      await shot('k9_stock');
      await page.getByRole('dialog').getByText(/^Selfie$/).click();
      await sleep(900);
      await shot('k9_selfie');
      await page.getByRole('dialog').getByText(/^3D model$/).click();
      await sleep(900);
      await shot('k9_3d');
    });
  }

  await ctx.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });

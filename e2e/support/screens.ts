import { expect } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import {
  addPet,
  addReminder,
  createInvite,
  openDisclosure,
  sendFinderMessage,
  shareEmergencyCard,
  signUp,
  waitSynced,
} from './app';
import { offerUpdate } from './sw-update';
import { appBaseURL } from './base-url';
import { pickerTrigger, segmentGroup } from './controls';
import { pane } from './profile';

/**
 * The table of screen states that QA-39 (axe), QA-40 (layout) and QA-32 walk. One entry per
 * in-scope row of SPEC-petcare-003 §5.1, plus each sheet and dialog. A later slice adds its rows
 * here and nothing else changes. Rows still in the increment-1 layout (listed in
 * scripts/pebble-legacy-allow.json) are added by the slice that converts them.
 */
export type Session = 'none' | 'demo' | 'account';

export interface Screen {
  /** The §5.1 ID, with a suffix for a state of that row, for example `S-04 lost`. */
  id: string;
  /** An address, or a function that makes one (for example by creating data first). */
  path: string | ((browser: Browser) => Promise<string>);
  session: Session;
  /** Waits until the state has loaded. */
  ready: (page: Page) => Promise<void>;
  /** Opens a sheet or dialog, or reaches a state, after the page loaded. */
  open?: (page: Page, browser: Browser) => Promise<void>;
  /** The widths it exists at (More is a phone page). All three when left out. */
  widths?: (390 | 900 | 1280)[];
  /** `overlay` is a sheet or dialog: QA-40 checks overflow, fonts and hit areas only. */
  kind?: 'page' | 'overlay';
  /** A two-column screen: its `.two` has two tracks at 1280 and one at 390. */
  two?: boolean;
  /** From 860 px: the `data-layout` of its panel grid (SPEC-petcare-004 5.5). */
  desk?: { layout: string };
  /**
   * An overlay's opener (UQ-10, S5-6): the control the state's `open` presses, by role and name. After one Escape
   * focus is on it, never on `body`. For a picker's open panel, and for a stacked child, it is the parent's trigger.
   */
  opener?: (page: Page) => Locator;
  /** Where focus lands instead, when the opener is gone after closing (the named element of 5.9.1 or 5.10.3). */
  focusAfter?: (page: Page) => Locator;
}

const heading =
  (name: string | RegExp, level = 1) =>
  async (page: Page) => {
    await expect(page.getByRole('heading', { level, name })).toBeVisible();
  };

/** The wizard's step heading is the page h1 on a phone and a panel h2 from 860 px. */
const wizardReady = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'Meet your newest family member' })).toBeVisible();
};

/** A pet's profile: a row opens it on a phone; from 860 px it already sits beside the list. */
const profile = async (page: Page) => {
  const tabs = page.getByRole('tablist');
  if (!(await tabs.isVisible()))
    await page.getByTestId('pet-row').filter({ hasText: 'Momo' }).click();
  await expect(tabs).toBeVisible();
};

const logOpener = (page: Page) => page.getByRole('button', { name: 'Log something' });
const logSheet = (page: Page) => page.getByRole('dialog', { name: 'Log something' });
const openLog = async (page: Page) => {
  await page.getByTestId('log-open').click();
  await expect(logSheet(page)).toBeVisible();
};
const logKind = (index: number) => async (page: Page) => {
  await openLog(page);
  await logSheet(page).locator('.types button').nth(index).click();
  // From 860 px the dialog keeps its own title above the form's, so the form's is the last one.
  await expect(logSheet(page).getByRole('heading', { level: 2 }).last()).not.toHaveText(
    'Log something',
  );
};

const dialogNamed = (name: string | RegExp) => (page: Page) => page.getByRole('dialog', { name });

/**
 * INC-petcare-002: the demo with the page clock pinned (Thursday 17 December 2026, 12:00), so "Last fed" and the day
 * groups of Feeding do not depend on when the suite runs. The demo seeds its week of logs relative to the clock at
 * that moment, so the pin comes first and "Reset demo" (local only, nothing is sent) seeds it again. It opens only.
 */
const MEALS_PINNED = new Date('2026-12-17T12:00:00Z');
const pinnedDemo = async (page: Page) => {
  await page.clock.setFixedTime(MEALS_PINNED);
  await page.getByRole('button', { name: 'Reset demo' }).click();
  // On a phone an open profile hides Home's list, whose rows stay in the page.
  await expect(page.getByTestId('pet-row').filter({ hasText: 'Momo' })).toBeAttached();
};
/** The demo pet's Care tab, on the pinned clock, with Feeding showing its Last fed line or "No meals logged yet". */
const mealsOpen = async (page: Page) => {
  await pinnedDemo(page);
  await profileTab('Care')(page);
  const feeding = pane(page).locator(".card[data-area='feeding']");
  await expect(feeding.getByRole('heading', { level: 2, name: 'Feeding' })).toBeVisible();
  await expect(feeding.getByText(/^Last fed: |^No meals logged yet$/)).toBeVisible();
};
/**
 * The repeat ask, shown: the meal form is opened at five minutes after the demo pet's newest meal (read from its
 * "Last fed" line, so no meal time is guessed), and the ticked preset is tapped, or its food typed when none is
 * ticked. The ask comes before anything is written, so the demo is left as it was.
 */
const mealRepeat = async (page: Page) => {
  await pinnedDemo(page);
  const kind = async () => {
    await openLog(page);
    await logSheet(page).locator('.types button').nth(0).click();
    await expect(logSheet(page).getByRole('heading', { level: 2 }).last()).not.toHaveText(
      'Log something',
    );
  };
  await kind();
  const line = (
    await logSheet(page)
      .getByText(/^Last fed: /)
      .innerText()
  ).trim();
  // The line says "Today, 7:00 AM" for today's meal and "Wed, Dec 16, 7:00 AM" for an earlier day.
  const parts =
    /^Last fed: (?:(Today)|\w{3}, (\w{3}) (\d{1,2})), (\d{1,2}):(\d{2}) ([AP]M) · (.+) · [^·]+$/.exec(
      line,
    );
  if (!parts) throw new Error(`S-09 meal, repeat needs a recent demo meal; the form says: ${line}`);
  const [, today, month, dayOfMonth, hour, minute, half, meal] = parts as unknown as [
    string,
    string | undefined,
    string | undefined,
    string | undefined,
    string,
    string,
    string,
    string,
  ];
  const hours = (Number(hour) % 12) + (half === 'PM' ? 12 : 0);
  const monthIndex = today
    ? -1
    : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(
        month ?? '',
      );
  // The line is in the page's own time zone (the host's, unless the context sets one), so the
  // moment is built there, not in UTC: on a host east of UTC a UTC reading lands hours off the meal
  // and the 30-minute ask never comes (DEF-073).
  const date = new Date(
    await page.evaluate(
      ({ pinned, monthIndex, day, hours, minute }) => {
        const d = new Date(pinned);
        if (monthIndex >= 0) d.setMonth(monthIndex, day);
        d.setHours(hours, minute + 5, 0, 0);
        return d.getTime();
      },
      {
        pinned: MEALS_PINNED.getTime(),
        monthIndex,
        day: Number(dayOfMonth),
        hours,
        minute: Number(minute),
      },
    ),
  );
  await page.keyboard.press('Escape');
  await expect(logSheet(page)).toHaveCount(0);
  await page.clock.setFixedTime(date);
  await kind();
  const ticked = logSheet(page).getByRole('button', { name: /last meal today$/ });
  if (await ticked.count()) {
    await ticked.click();
  } else {
    await logSheet(page)
      .getByLabel('Food')
      .fill(meal.replace(/, [\d.]+ \S+$/, ''));
    await logSheet(page).getByRole('button', { name: 'Save meal' }).click();
  }
  await expect(logSheet(page).getByRole('button', { name: 'Log another' })).toBeVisible();
};

/** A real 1x1 PNG, so the server's content sniffing accepts it as a receipt. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Adds an expense through the full sheet on /expenses. */
const addExpense = async (page: Page, amount: string, currency: string, receipt = false) => {
  await page.getByRole('button', { name: /^Add (an )?expense$/ }).click();
  await page.getByLabel('Amount').fill(amount);
  await page.getByLabel('Currency').fill(currency);
  if (receipt) {
    await page
      .getByLabel('Receipt (optional)')
      .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG });
  }
  await dialogNamed('Add expense')(page).getByRole('button', { name: 'Add expense' }).click();
  await expect(dialogNamed('Add expense')(page)).toBeHidden();
};

/** Types a name on step 1 of the add-pet wizard and continues to the step. */
const wizardStep = (step: 2 | 3) => async (page: Page) => {
  await page.getByLabel('Name', { exact: true }).fill('Momo');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'A few details' })).toBeVisible();
  if (step === 2) return;
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Reminders for Momo' })).toBeVisible();
};

const membersLoaded = async (page: Page) => {
  await expect(page.getByRole('heading', { level: 1, name: 'Household' })).toBeVisible();
  await expect(page.getByTestId('member-row').first()).toBeVisible();
};

// A second person joins the matrix account's household once per session, for the member sheet.
const guests = new WeakSet<Page>();
const withGuest = async (page: Page, browser: Browser) => {
  if (!guests.has(page)) {
    await createInvite(page);
    const code = (await page.getByTestId('invite-code').textContent()) ?? '';
    const context = await browser.newContext({ baseURL: appBaseURL() });
    try {
      const guest = await context.newPage();
      await signUp(guest, 'guest');
      await guest.goto('/join');
      await guest.getByLabel('Invite code').fill(code.toLowerCase());
      await guest.getByRole('button', { name: 'Check code' }).click();
      await guest.getByRole('button', { name: 'Join household' }).click();
      await expect(guest.getByRole('navigation', { name: 'Main' })).toBeVisible();
    } finally {
      await context.close();
    }
    guests.add(page);
    await page.reload();
    await membersLoaded(page);
  }
};
const manageGuest = async (page: Page, browser: Browser) => {
  await withGuest(page, browser);
  await page.getByRole('button', { name: 'Manage guest Person' }).click();
  await expect(dialogNamed('guest Person')(page)).toBeVisible();
};

/** A well-formed invite token, so /join shows its signed-out invite wording. */
const INVITE_TOKEN = 'A'.repeat(43);

// Public emergency pages need data: one account per variant, made the first time it is asked for.
const publicCards = new Map<string, Promise<string>>();
const publicCard =
  (lost: boolean, board = false) =>
  (browser: Browser) => {
    const key = `${lost ? 'lost' : 'normal'}${board ? '-board' : ''}`;
    let made = publicCards.get(key);
    if (!made) {
      made = shareEmergencyCard(browser, { lost, board });
      publicCards.set(key, made);
    }
    return made;
  };

// P1b-3: Settings, Sync activity and the Emergency hub. A pet and its card are made once per session.
const pets = new WeakSet<Page>();
const cards = new WeakSet<Page>();
const withPet = async (page: Page) => {
  if (!pets.has(page)) {
    await addPet(page, 'Momo');
    pets.add(page);
    await page.goto('/emergency');
  }
};

/** The profile of the demo pet (Home on the phone, beside the list from 860 px), on one tab. */
const profileTab = (tab: string) => async (page: Page) => {
  await profile(page);
  await page.getByRole('tab', { name: tab, exact: true }).click();
};
const profileDetails = async (page: Page) => {
  await profile(page);
  await openDisclosure(page, 'Details');
};
/**
 * Archives the named pet as "Passed away" from its profile, unless it is archived already. It starts
 * on Home: from 860 px a profile hides Home's list (`.split .listcol`), whose rows stay in the page.
 */
const passAway = async (page: Page, name: string) => {
  await page.goto('/');
  await expect(page.getByTestId('pet-row').first()).toBeVisible();
  const row = page.getByTestId('pet-row').filter({ hasText: name });
  if ((await row.count()) === 0) return;
  await row.click();
  await openDisclosure(page, 'Details');
  await page.getByRole('button', { name: 'Archive pet' }).click();
  const dialog = dialogNamed(/^Archive .+[?]$/)(page);
  await segmentGroup(dialog, 'Reason').getByRole('button', { name: 'Passed away' }).click();
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(pane(page).getByText(new RegExp(`^${name} passed away on `))).toBeVisible();
};
/** Restores the named pet from Remembered when an earlier state archived it, and returns to Home. */
const restoreIfArchived = async (page: Page, name: string) => {
  if ((await page.getByTestId('pet-row').filter({ hasText: name }).count()) > 0) return;
  await page.goto('/');
  await openRemembered(page);
  await page.getByRole('link').filter({ hasText: name }).click();
  await openDisclosure(page, 'Details');
  await page.getByRole('button', { name: 'Restore pet' }).click();
  await expect(pane(page).getByText(new RegExp(`^${name} passed away on `))).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByTestId('pet-row').filter({ hasText: name })).toBeVisible();
  await profile(page);
};
/** Home's "Remembered" group, open (a phone starts it closed). */
const openRemembered = async (page: Page) => {
  await openDisclosure(page, 'Remembered');
};
/** A pet's profile in a fresh account, on one tab. */
const newPetTab = (tab: string) => async (page: Page) => {
  await withPet(page);
  await page.goto('/');
  await profileTab(tab)(page);
};
const profileOpener =
  (tab: string, button: string, dialog: string, disclosure?: string) => async (page: Page) => {
    await profileTab(tab)(page);
    if (disclosure) await openDisclosure(page, disclosure);
    await page.getByRole('button', { name: button }).click();
    await expect(dialogNamed(dialog)(page)).toBeVisible();
  };
/** Opens a Picker's panel by its field label and waits for it (role and name, `:popover-open`). */
const openPickerPanel = async (page: Page, label: string) => {
  const trigger = page
    .getByRole('button', { name: new RegExp(`^${label}`) })
    .and(page.locator('[data-picker-trigger]'));
  await trigger.click();
  const panel = trigger
    .locator('xpath=ancestor::*[contains(@class, "pickfld")][1]')
    .locator('.pickpanel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('combobox')).toBeFocused();
  return panel;
};
const sidebarReady = async (page: Page) => {
  await expect(page.getByRole('complementary', { name: 'Sidebar' })).toBeVisible();
};
const mainReady = async (page: Page) => {
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
};
const withCard = async (page: Page) => {
  await withPet(page);
  if (cards.has(page)) return;
  await page.getByRole('button', { name: 'Set up card' }).click();
  await page.getByLabel('My phone number', { exact: true }).check();
  await page.getByLabel('Phone number to show').fill('+1 555 0100');
  await page.getByLabel('Notes', { exact: true }).check();
  await page.getByLabel('Notes for a finder').fill('Shy, will hide');
  await page.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Saved.' })).toBeVisible();
  await waitSynced(page);
  cards.add(page);
};
const settingsReady = async (page: Page) => {
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Push reminders' })).toBeVisible();
};
const calendarSwitch = (page: Page) => page.getByRole('switch', { name: 'Calendar feed' });
const emergencyReady = async (page: Page) => {
  await expect(page.getByRole('heading', { level: 1, name: 'Emergency card' })).toBeVisible();
  await expect(page.getByText('Microchip').first()).toBeVisible();
};
const markLost = (page: Page) => page.getByRole('button', { name: /^Mark .+ as lost$/ });

/** On /emergency with a card: the link exists (made if not), and the page has loaded it. */
const withLink = async (page: Page) => {
  await withCard(page);
  await page.goto('/emergency');
  const create = page.getByRole('button', { name: 'Create link' });
  const link = page.getByTestId('emergency-link');
  await expect(link.or(create)).toBeVisible();
  if (await create.isVisible()) await create.click();
  await expect(link).toBeVisible();
};

/** The response to the owner's "seen" mark for an emergency card. Start it before the page load. */
const seenResponse = (page: Page) =>
  page.waitForResponse(
    (r) => /\/api\/emergency\/[^/]+\/seen$/.test(r.url()) && r.request().method() === 'PUT',
  );

// DIS-petcare-013: one household note and one hidden finder reply, made once per session.
const boards = new WeakSet<Page>();
const newsMade = new WeakSet<Page>();
const withBoard = async (page: Page, browser: Browser) => {
  await withLink(page);
  if (boards.has(page)) return;
  const path = new URL((await page.getByTestId('emergency-link').textContent()) ?? '').pathname;
  await page.getByLabel('Leave a message for finders').fill('Call us any time');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(page.getByText("Your household's message")).toBeVisible();
  await sendFinderMessage(browser, path, 'Found near the park');
  // Opening S-33 marks the scan and the message seen (PUT .../seen); wait for that and for the
  // dot to go, so the state is the same on every run (SPEC-petcare-003 5.7.8).
  const seen = seenResponse(page);
  await page.goto('/emergency');
  await seen;
  await page.getByRole('button', { name: 'Hide from the tag page' }).click();
  await expect(page.getByText('Hidden', { exact: true })).toBeVisible();
  await expect(page.locator('.ndot')).toHaveCount(0);
  boards.add(page);
};

export const SCREENS: Screen[] = [
  // P1b-1: account and public pages
  { id: 'S-01', path: '/sign-in', session: 'none', ready: heading('Sign in') },
  { id: 'S-02', path: '/sign-up', session: 'none', ready: heading('Create your account') },
  { id: 'S-03 signed out', path: '/join', session: 'none', ready: heading('Join a household') },
  {
    id: 'S-03 signed out with link',
    path: `/join#${INVITE_TOKEN}`,
    session: 'none',
    ready: async (page) => {
      await expect(
        page.getByText('Sign in or create an account to use your invite.'),
      ).toBeVisible();
    },
  },
  {
    id: 'S-03 signed in',
    path: '/join',
    session: 'account',
    ready: async (page) => {
      await expect(page.getByRole('button', { name: 'Check code' })).toBeVisible();
    },
  },
  {
    id: 'S-04 gone',
    path: `/e/${'x'.repeat(43)}`,
    session: 'none',
    ready: async (page) => {
      await expect(page.getByText('This link is no longer active.')).toBeVisible();
    },
  },
  { id: 'S-04 normal', path: publicCard(false), session: 'none', ready: heading('Momo') },
  {
    id: 'S-04 lost',
    path: publicCard(true),
    session: 'none',
    ready: async (page) => {
      await expect(page.getByRole('alert').filter({ hasText: 'This pet is lost' })).toBeVisible();
    },
  },
  {
    // DIS-petcare-013: a household note and a finder message on the public board.
    id: 'S-04 with messages',
    path: publicCard(false, true),
    session: 'none',
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Messages' })).toBeVisible();
      await expect(page.getByText('Found near the park')).toBeVisible();
    },
  },
  {
    // DIS-petcare-015 F3: after a finder sends (the page reads the board again, not the card):
    // the sent line, the check-back line and "Send another message". A card made for the state
    // each time (not the cached ones), because sending changes its board.
    id: 'S-04 sent',
    path: (browser) => shareEmergencyCard(browser, { board: true }),
    session: 'none',
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Messages' })).toBeVisible();
    },
    open: async (page) => {
      await page.getByLabel('Message (anyone with this tag can read it)').fill('I am on my way');
      await page.getByRole('button', { name: 'Send to the owner' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Sent.' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Send another message' })).toBeVisible();
      await expect(page.locator('ul.msgs li').filter({ hasText: 'I am on my way' })).toBeVisible();
    },
  },
  {
    id: 'S-05 signed out',
    path: '/no-such-page',
    session: 'none',
    ready: heading('Page not found'),
  },
  {
    id: 'S-05 in the shell',
    path: '/no-such-page',
    session: 'demo',
    ready: heading('Page not found'),
    desk: { layout: 'single' },
  },

  // SPEC-petcare-004 D1: Home's first run (before the account has a pet), then the shell states.
  {
    id: 'S-10 first run',
    path: '/',
    session: 'account',
    ready: async (page) => {
      await expect(page.locator('.empty').getByText(/^Add your first pet/)).toBeVisible();
      await expect(page.getByRole('link', { name: 'Add a pet' }).first()).toBeVisible();
    },
    desk: { layout: 'single' },
  },
  ...(['expanded', 'collapsed'] as const).map((state): Screen => ({
    id: `S-06 ${state}`,
    path: '/',
    session: 'account',
    widths: [900, 1280],
    ready: sidebarReady,
    open: async (page) => {
      await page.evaluate((value) => localStorage.setItem('pc:sidebar', value), state);
      await page.reload();
      await sidebarReady(page);
      await expect(page.locator('.app')).toHaveAttribute('data-sidebar', state);
    },
    desk: { layout: 'single' },
  })),
  {
    id: 'S-06 offline',
    path: '/',
    session: 'account',
    widths: [900, 1280],
    ready: sidebarReady,
    open: async (page) => {
      await page.context().setOffline(true);
      // A sync already in flight can land after the event and report online again; repeat the
      // event until the status holds.
      await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await expect(page.getByTestId('connectivity')).toHaveText('Offline', { timeout: 1000 });
      }).toPass({ timeout: 15_000 });
    },
    desk: { layout: 'single' },
  },
  {
    id: 'S-07',
    path: '/',
    session: 'demo',
    ready: async (page) => {
      await expect(page.getByRole('region', { name: 'Demo mode' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Reset demo' })).toBeVisible();
    },
    desk: { layout: 'home' },
  },

  // Already Pebble (P1, P2): shell, demo banner, toast, Log sheet, Home, profile header, More
  {
    id: 'S-10',
    path: '/',
    session: 'demo',
    ready: async (page) => {
      await expect(page.getByRole('region', { name: 'Demo mode' })).toBeVisible();
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    desk: { layout: 'home' },
  },
  {
    id: 'S-09 chooser',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: logOpener,
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: openLog,
  },
  ...[
    ['meal', 0],
    ['walk', 1],
    ['medication', 2],
    ['grooming', 3],
    ['weight', 4],
    ['note', 5],
    ['expense', 6],
    ['vet visit', 7],
    ['photo', 8],
  ].map(([kind, index]): Screen => ({
    id: `S-09 ${kind}`,
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: logOpener,
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: logKind(index as number),
  })),
  {
    id: 'S-11 overview',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'overview' },
    ready: profile,
  },
  {
    id: 'S-12 menu',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'overview' },
    ready: profile,
    open: async (page) => {
      await page
        .getByLabel(/^More actions: /)
        .first()
        .click();
      await expect(page.getByRole('button', { name: 'Snooze 1 hour' }).first()).toBeVisible();
    },
  },
  {
    id: 'S-13',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'overview' },
    ready: profile,
    open: async (page) => {
      await expect(page.getByRole('heading', { level: 2, name: 'Weight' })).toBeVisible();
      await expect(page.getByRole('img', { name: /^Weight/ })).toBeVisible();
    },
  },
  {
    id: 'S-48',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'health' },
    ready: profile,
    open: async (page) => {
      await profileTab('Health')(page);
      await expect(page.getByRole('heading', { level: 2, name: 'Recent activity' })).toBeVisible();
    },
  },
  {
    id: 'S-17',
    path: '/more',
    session: 'demo',
    widths: [390],
    ready: heading('More'),
  },

  // P1b-2: expenses, household, contacts and the file viewer
  {
    id: 'S-24 list',
    desk: { layout: 'contacts' },
    path: '/contacts',
    session: 'demo',
    ready: async (page) => {
      await expect(page.getByRole('heading', { level: 1, name: 'Contacts' })).toBeVisible();
      await expect(page.getByTestId('contact-row').first()).toBeVisible();
    },
  },
  {
    id: 'S-24 add sheet',
    path: '/contacts',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: /^Add (a )?contact$/ }),
    ready: heading('Contacts'),
    open: async (page) => {
      await page.getByRole('button', { name: /^Add (a )?contact$/ }).click();
      await expect(dialogNamed('Add contact')(page)).toBeVisible();
    },
  },
  {
    id: 'S-18 month',
    path: '/expenses',
    session: 'demo',
    two: true,
    ready: heading('Expenses'),
    desk: { layout: 'expenses' },
  },
  {
    id: 'S-18 year, by pet open',
    desk: { layout: 'expenses' },
    path: '/expenses',
    session: 'demo',
    two: true,
    ready: heading('Expenses'),
    open: async (page) => {
      await page
        .getByRole('group', { name: 'Period' })
        .getByRole('button', { name: 'This year' })
        .click();
      await expect(page.getByTestId('expense-total').first()).toBeVisible();
      await openDisclosure(page, 'By pet');
      await expect(page.getByRole('table', { name: 'Spending by pet' })).toBeVisible();
    },
  },
  {
    id: 'S-19',
    path: '/expenses',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: /^Add (an )?expense$/ }),
    ready: heading('Expenses'),
    open: async (page) => {
      await page.getByRole('button', { name: /^Add (an )?expense$/ }).click();
      await expect(dialogNamed('Add expense')(page)).toBeVisible();
    },
  },
  {
    id: 'S-20 demo',
    desk: { layout: 'household' },
    path: '/household',
    session: 'demo',
    two: true,
    ready: async (page) => {
      await expect(page.getByTestId('member-row').first()).toBeVisible();
    },
  },
  {
    id: 'S-24 empty',
    desk: { layout: 'single' },
    path: '/contacts',
    session: 'account',
    ready: async (page) => {
      await expect(page.locator('.empty').getByText(/^No contacts yet\./)).toBeVisible();
    },
  },
  {
    id: 'S-18 empty',
    desk: { layout: 'expenses' },
    path: '/expenses',
    session: 'account',
    two: true,
    ready: async (page) => {
      await expect(page.locator('.empty').getByText(/^No expenses yet\./)).toBeVisible();
    },
  },
  {
    id: 'S-16 step 1',
    desk: { layout: 'wizard' },
    path: '/pets/new',
    session: 'account',
    ready: wizardReady,
  },
  {
    id: 'S-16 step 2',
    desk: { layout: 'wizard' },
    path: '/pets/new',
    session: 'account',
    ready: wizardReady,
    open: wizardStep(2),
  },
  {
    id: 'S-16 step 3',
    desk: { layout: 'wizard' },
    path: '/pets/new',
    session: 'account',
    ready: wizardReady,
    open: wizardStep(3),
  },
  {
    id: 'S-16 step 3, reminder opened',
    desk: { layout: 'wizard' },
    path: '/pets/new',
    session: 'account',
    ready: wizardReady,
    open: async (page) => {
      await wizardStep(3)(page);
      await page
        .locator('.sugrow')
        .filter({ hasText: 'Daily walk' })
        .getByRole('button', { name: /Change/ })
        .click();
      await expect(page.getByLabel('Time')).toBeVisible();
    },
  },
  {
    id: 'S-20 owner',
    path: '/household',
    session: 'account',
    two: true,
    ready: membersLoaded,
    desk: { layout: 'household' },
  },
  {
    id: 'S-21 invite sheet',
    path: '/household',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Invite', exact: true }),
    ready: membersLoaded,
    open: async (page) => {
      await page.getByRole('button', { name: 'Invite', exact: true }).click();
      await expect(dialogNamed('Invite someone')(page)).toBeVisible();
    },
  },
  {
    id: 'S-21 new invite',
    desk: { layout: 'household' },
    path: '/household',
    session: 'account',
    two: true,
    ready: membersLoaded,
    open: async (page) => {
      await createInvite(page, 'Viewer');
      await expect(page.getByRole('region', { name: 'New invite' })).toBeVisible();
      await expect(page.getByRole('img', { name: 'QR code of the invite link' })).toBeVisible();
      await expect(page.getByRole('heading', { level: 2, name: 'Open invites' })).toBeVisible();
    },
  },
  {
    id: 'S-49',
    path: '/household',
    session: 'demo',
    two: true,
    ready: async (page) => {
      await expect(page.getByRole('heading', { level: 2, name: 'Recent care' })).toBeVisible();
    },
    widths: [900, 1280],
    desk: { layout: 'household' },
  },
  {
    id: 'S-22 member sheet',
    path: '/household',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Manage guest Person' }),
    ready: membersLoaded,
    open: manageGuest,
  },
  {
    id: 'S-22 transfer dialog',
    path: '/household',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Make guest Person the owner' }),
    ready: membersLoaded,
    open: async (page, browser) => {
      await manageGuest(page, browser);
      await page.getByRole('button', { name: 'Make guest Person the owner' }).click();
      await expect(dialogNamed('Transfer ownership')(page)).toBeVisible();
    },
  },
  {
    id: 'S-23 leave dialog',
    path: '/household',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Leave household' }),
    ready: membersLoaded,
    open: async (page) => {
      await page.getByRole('button', { name: 'Leave household' }).click();
      await expect(dialogNamed('Leave this household?')(page)).toBeVisible();
    },
  },
  {
    id: 'S-23 last owner',
    path: '/household',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Leave household' }),
    ready: membersLoaded,
    open: async (page) => {
      await page.getByRole('button', { name: 'Leave household' }).click();
      await page.getByRole('button', { name: 'Leave', exact: true }).click();
      await expect(
        dialogNamed('Leave this household?')(page).getByText(
          'Make another member the owner before you leave.',
        ),
      ).toBeVisible();
    },
  },
  {
    id: 'S-18 spending',
    desk: { layout: 'expenses' },
    path: '/expenses',
    session: 'account',
    two: true,
    ready: heading('Expenses'),
    open: async (page) => {
      await addExpense(page, '12.50', 'USD', true);
      await addExpense(page, '1500', 'NPR');
      await expect(page.getByTestId('expense-total')).toHaveCount(2);
      // Let the receipt upload finish, so the viewer finds the file.
      await waitSynced(page);
    },
  },
  {
    id: 'S-47',
    path: '/expenses',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'View Receipt (optional)' }),
    ready: async (page) => {
      await expect(page.getByRole('button', { name: 'View Receipt (optional)' })).toBeVisible();
    },
    open: async (page) => {
      await page.getByRole('button', { name: 'View Receipt (optional)' }).click();
      await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
    },
  },
  // P1b-3: Settings, Sync activity and the Emergency hub
  {
    id: 'S-25 demo',
    desk: { layout: 'settings' },
    path: '/settings',
    session: 'demo',
    two: true,
    ready: settingsReady,
  },
  {
    id: 'S-32 demo',
    desk: { layout: 'sync' },
    path: '/sync',
    session: 'demo',
    two: true,
    ready: heading('Sync activity'),
  },
  {
    id: 'S-33 demo',
    desk: { layout: 'emergency' },
    path: '/emergency',
    session: 'demo',
    two: true,
    ready: emergencyReady,
  },
  {
    id: 'S-34 demo',
    path: '/emergency',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Edit card' }).first(),
    ready: emergencyReady,
    open: async (page) => {
      await page.getByRole('button', { name: 'Edit card' }).first().click();
      await expect(dialogNamed('What a finder sees')(page)).toBeVisible();
    },
  },
  {
    id: 'S-25',
    desk: { layout: 'settings' },
    path: '/settings',
    session: 'account',
    two: true,
    ready: settingsReady,
  },
  {
    id: 'S-27',
    desk: { layout: 'settings' },
    path: '/settings',
    session: 'account',
    two: true,
    ready: settingsReady,
  },
  {
    id: 'S-26 timing open',
    desk: { layout: 'settings' },
    path: '/settings',
    session: 'account',
    two: true,
    ready: settingsReady,
    open: async (page) => {
      await openDisclosure(page, 'Reminder timing');
      await expect(page.getByLabel('Minutes before: Vet visits')).toBeVisible();
    },
  },
  {
    id: 'S-28 link sheet',
    path: '/settings',
    session: 'account',
    kind: 'overlay',
    opener: calendarSwitch,
    ready: settingsReady,
    open: async (page) => {
      await calendarSwitch(page).click();
      await expect(dialogNamed('Calendar')(page)).toBeVisible();
      await expect(page.getByLabel('Calendar address')).toBeVisible();
    },
  },
  {
    id: 'S-28 turn-off dialog',
    path: '/settings',
    session: 'account',
    kind: 'overlay',
    opener: calendarSwitch,
    ready: async (page) => {
      await settingsReady(page);
      await expect(calendarSwitch(page)).toHaveAttribute('aria-checked', 'true');
    },
    open: async (page) => {
      await calendarSwitch(page).click();
      await expect(dialogNamed('Turn off the calendar feed?')(page)).toBeVisible();
    },
  },
  {
    id: 'S-29 password sheet',
    path: '/settings',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Change password' }),
    ready: settingsReady,
    open: async (page) => {
      await page.getByRole('button', { name: 'Change password' }).click();
      await expect(dialogNamed('Change password')(page)).toBeVisible();
    },
  },
  {
    id: 'S-30 delete dialog',
    path: '/settings',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Delete account', exact: true }),
    ready: settingsReady,
    open: async (page) => {
      await page.getByRole('button', { name: 'Delete account', exact: true }).click();
      await expect(dialogNamed('Delete your account?')(page)).toBeVisible();
    },
  },
  {
    id: 'S-32',
    desk: { layout: 'sync' },
    path: '/sync',
    session: 'account',
    two: true,
    ready: async (page) => {
      await expect(page.getByRole('heading', { level: 1, name: 'Sync activity' })).toBeVisible();
      await expect(page.getByText('Nothing to review.')).toBeVisible();
    },
  },
  {
    id: 'S-33 no pet',
    desk: { layout: 'single' },
    path: '/emergency',
    session: 'account',
    ready: async (page) => {
      await expect(page.getByText(/^No pets yet\./)).toBeVisible();
    },
  },
  {
    id: 'S-33 no card',
    desk: { layout: 'emergency' },
    path: '/emergency',
    session: 'account',
    two: true,
    ready: heading('Emergency card'),
    open: async (page) => {
      await withPet(page);
      await emergencyReady(page);
      await expect(page.getByRole('button', { name: 'Set up card' })).toBeVisible();
    },
  },
  {
    id: 'S-34',
    path: '/emergency',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Set up card' }),
    ready: heading('Emergency card'),
    open: async (page) => {
      await withPet(page);
      await page.getByRole('button', { name: 'Set up card' }).click();
      await expect(dialogNamed('What a finder sees')(page)).toBeVisible();
    },
  },
  {
    id: 'S-33 card saved',
    desk: { layout: 'emergency' },
    path: '/emergency',
    session: 'account',
    two: true,
    ready: heading('Emergency card'),
    open: async (page) => {
      await withCard(page);
      await page.goto('/emergency');
      await expect(page.getByText('+1 555 0100').first()).toBeVisible();
    },
  },
  {
    id: 'S-33 link created',
    desk: { layout: 'emergency' },
    path: '/emergency',
    session: 'account',
    two: true,
    ready: async (page) => {
      await expect(page.getByRole('button', { name: 'Create link' })).toBeVisible();
    },
    open: async (page) => {
      await page.getByRole('button', { name: 'Create link' }).click();
      await expect(page.getByRole('img', { name: 'QR code of the emergency link' })).toBeVisible();
      await expect(page.getByTestId('emergency-link')).toBeVisible();
    },
  },
  {
    // DIS-petcare-010 E1: the link is stored, so a session that made one has it after a load;
    // a walk that has not made one yet (the overlay walk) makes it first.
    id: 'S-33 link dialog',
    path: '/emergency',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Make a new link' }),
    ready: heading('Emergency card'),
    open: async (page) => {
      await withCard(page);
      await page.goto('/emergency');
      const create = page.getByRole('button', { name: 'Create link' });
      const link = page.getByTestId('emergency-link');
      await expect(link.or(create)).toBeVisible();
      if (await create.isVisible()) await create.click();
      await expect(link).toBeVisible();
      await page.getByRole('button', { name: 'Make a new link' }).click();
      await expect(dialogNamed('Make a new link?')(page)).toBeVisible();
    },
  },
  {
    id: 'S-35',
    path: '/emergency',
    session: 'account',
    kind: 'overlay',
    opener: markLost,
    ready: async (page) => {
      await expect(markLost(page)).toBeVisible();
    },
    open: async (page) => {
      await markLost(page).click();
      await expect(dialogNamed(/^Mark .+ as lost$/)(page)).toBeVisible();
    },
  },
  {
    id: 'S-33 lost',
    desk: { layout: 'emergency' },
    path: '/emergency',
    session: 'account',
    two: true,
    ready: async (page) => {
      await expect(markLost(page)).toBeVisible();
    },
    open: async (page) => {
      await markLost(page).click();
      await page.getByLabel('Message for a finder').fill('Please call me');
      await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Lost mode is on.' })).toBeVisible();
    },
  },
  {
    // DIS-petcare-015 F1: Momo is lost, so the profile header carries the Lost pill (no news yet).
    id: 'S-11 lost',
    path: '/',
    session: 'account',
    two: true,
    desk: { layout: 'overview' },
    ready: async (page) => {
      await withPet(page);
      await page.goto('/emergency');
      await expect(
        markLost(page).or(page.getByRole('button', { name: 'Turn off lost mode' })),
      ).toBeVisible();
      if (await markLost(page).isVisible()) {
        await markLost(page).click();
        await page.getByLabel('Message for a finder').fill('Please call me');
        await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
        await expect(
          page.getByRole('status').filter({ hasText: 'Lost mode is on.' }),
        ).toBeVisible();
      }
      await page.goto('/');
      await profile(page);
      await expect(page.getByRole('link', { name: 'Lost: open the emergency card' })).toBeVisible();
    },
  },
  {
    // DIS-petcare-013: the composer, a household note with Delete, a hidden finder reply.
    id: 'S-33 messages',
    desk: { layout: 'emergency' },
    path: '/emergency',
    session: 'account',
    two: true,
    ready: heading('Emergency card'),
    open: async (page, browser) => {
      await withBoard(page, browser);
      await expect(page.getByRole('button', { name: 'Show on the tag page' })).toBeVisible();
    },
  },
  {
    // DIS-petcare-013: "Turn off lost mode" while a link exists opens the reunion dialog.
    id: 'S-33 reunion dialog',
    path: '/emergency',
    session: 'account',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Turn off lost mode' }),
    // Turning lost mode off swaps the opener for "Mark as lost" (EmergencyPanel focusNext 'lost', SPEC 5.9.1).
    focusAfter: markLost,
    ready: heading('Emergency card'),
    open: async (page) => {
      await withLink(page);
      if (await markLost(page).isVisible()) {
        await markLost(page).click();
        await page.getByLabel('Message for a finder').fill('Please call me');
        await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
      }
      await page.getByRole('button', { name: 'Turn off lost mode' }).click();
      await expect(dialogNamed('Momo is home!')(page)).toBeVisible();
    },
  },
  // P1b-4: pet profile panels
  {
    id: 'S-37',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'overview' },
    ready: profile,
    open: async (page) => {
      await profileDetails(page);
      await expect(page.getByRole('button', { name: 'Edit details' }).first()).toBeVisible();
    },
  },
  {
    id: 'S-38',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Edit details' }).first(),
    ready: profile,
    open: async (page) => {
      await profileDetails(page);
      await page.getByRole('button', { name: 'Edit details' }).first().click();
      await expect(dialogNamed(/^Edit /)(page)).toBeVisible();
    },
  },
  {
    id: 'S-39',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Archive pet' }),
    ready: profile,
    open: async (page) => {
      await profileDetails(page);
      await page.getByRole('button', { name: 'Archive pet' }).click();
      await expect(dialogNamed(/^Archive .+[?]$/)(page)).toBeVisible();
    },
  },
  {
    id: 'S-40 health',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'health' },
    ready: profile,
    open: async (page) => {
      await profileTab('Health')(page);
      await expect(page.getByRole('list', { name: 'Vaccinations' })).toBeVisible();
    },
  },
  {
    id: 'S-40 add',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Add a vaccination' }),
    ready: profile,
    open: profileOpener('Health', 'Add a vaccination', 'Add vaccination'),
  },
  {
    id: 'S-41 add',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Add a medication' }),
    ready: profile,
    open: profileOpener('Health', 'Add a medication', 'Add medication'),
  },
  {
    id: 'S-42 open',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'health' },
    ready: profile,
    open: async (page) => {
      await profileTab('Health')(page);
      await openDisclosure(page, 'Vet visits');
      await expect(page.getByRole('button', { name: 'Add a visit' })).toBeVisible();
    },
  },
  {
    id: 'S-42 add',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Add a visit' }),
    ready: profile,
    open: profileOpener('Health', 'Add a visit', 'Add visit', 'Vet visits'),
  },
  {
    id: 'S-43 history',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'health' },
    ready: profile,
    open: async (page) => {
      await profileTab('Health')(page);
      await openDisclosure(page, 'All measurements');
      await expect(page.getByRole('table', { name: 'All measurements' })).toBeVisible();
    },
  },
  {
    id: 'S-43 add',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Add a measurement' }),
    ready: profile,
    open: profileOpener('Health', 'Add a measurement', 'Add measurement'),
  },
  {
    id: 'S-44 condition',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Add a condition' }),
    ready: profile,
    open: profileOpener('Health', 'Add a condition', 'Add condition'),
  },
  {
    id: 'S-44 symptom',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Add a symptom' }),
    ready: profile,
    open: profileOpener('Health', 'Add a symptom', 'Add symptom'),
  },
  {
    id: 'S-45',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'files' },
    ready: profile,
    open: async (page) => {
      await profileTab('Files')(page);
      await expect(pane(page).getByTestId('drop-zone')).toBeVisible();
      // From 860 px the grid is single until the demo's documents have loaded, then files.
      if ((page.viewportSize()?.width ?? 0) >= 860) {
        await expect(pane(page).locator('.two[data-layout]')).toHaveAttribute(
          'data-layout',
          'files',
        );
      }
    },
  },
  {
    id: 'S-46',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => pane(page).locator('button').filter({ hasText: 'Choose a file' }),
    ready: profile,
    open: async (page) => {
      await profileTab('Files')(page);
      // The real path: the button opens the file chooser, so focus sits on it when the sheet opens.
      const chooser = page.waitForEvent('filechooser');
      await pane(page).locator('button').filter({ hasText: 'Choose a file' }).click();
      await (
        await chooser
      ).setFiles({
        name: 'record.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4'),
      });
      await expect(dialogNamed('Add document')(page)).toBeVisible();
    },
  },
  {
    id: 'S-40 empty',
    path: '/',
    session: 'account',
    two: true,
    desk: { layout: 'health' },
    ready: mainReady,
    open: async (page) => {
      await newPetTab('Health')(page);
      await expect(
        pane(page)
          .locator('.empty')
          .getByText(/^No vaccines yet./),
      ).toBeVisible();
    },
  },
  {
    id: 'S-50 empty',
    path: '/',
    session: 'account',
    two: true,
    desk: { layout: 'lists' },
    ready: mainReady,
    open: async (page) => {
      await page.goto('/list?mode=upcoming');
      await expect(page.getByText('Nothing coming up in the next 30 days.')).toBeVisible();
    },
  },
  {
    id: 'S-45 empty',
    path: '/',
    session: 'account',
    two: true,
    desk: { layout: 'single' },
    ready: mainReady,
    open: async (page) => {
      await newPetTab('Files')(page);
      await expect(
        pane(page)
          .locator('.empty')
          .getByText(/^No files yet./),
      ).toBeVisible();
    },
  },
  // P4: the Care tab (Today, Reminders, Feeding) and the reminder sheet
  {
    id: 'S-14 today',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'care' },
    ready: profile,
    open: async (page) => {
      await profileTab('Care')(page);
      await expect(page.getByRole('heading', { level: 2, name: 'Today' })).toBeVisible();
    },
  },
  {
    id: 'S-50 upcoming',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'lists' },
    ready: mainReady,
    open: async (page) => {
      await page.goto('/list?mode=upcoming');
      await expect(page.getByRole('heading', { level: 2, name: 'Upcoming' })).toBeVisible();
    },
  },
  {
    id: 'S-50 done',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'lists' },
    ready: mainReady,
    open: async (page) => {
      await page.goto('/list?mode=done');
      await expect(page.getByRole('heading', { level: 2, name: 'Done' })).toBeVisible();
    },
  },
  {
    id: 'S-15 list, feeding open',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'care' },
    ready: profile,
    open: async (page) => {
      await profileTab('Care')(page);
      await addReminder(page, { title: 'Matrix walk', repeat: 'Daily', time: '18:00' });
      await expect(
        pane(page).getByTestId('reminder-row').filter({ hasText: 'Matrix walk' }),
      ).toBeVisible();
      await openDisclosure(page, 'Feeding');
      // Some demo pets have a feeding routine and some do not.
      await expect(
        pane(page).locator('details.disc[open], .card').filter({ hasText: 'Meals are never' }),
      ).toBeVisible();
    },
  },
  {
    id: 'S-15 new',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: /^Add a reminder for/ }),
    ready: profile,
    open: profileOpener('Care', 'Add a reminder for', 'New reminder'),
  },
  {
    id: 'S-15 new, weekly',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: /^Add a reminder for/ }),
    ready: profile,
    open: async (page) => {
      await profileOpener('Care', 'Add a reminder for', 'New reminder')(page);
      await dialogNamed('New reminder')(page)
        .getByRole('group', { name: 'Repeat' })
        .getByRole('button', { name: 'Weekly' })
        .click();
      await expect(page.getByRole('group', { name: 'Days of the week' })).toBeVisible();
    },
  },
  {
    id: 'S-15 edit',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Edit reminder: Matrix groom' }),
    ready: profile,
    open: async (page) => {
      await profileTab('Care')(page);
      await addReminder(page, { title: 'Matrix groom', repeat: 'Daily', time: '18:00' });
      await page.getByRole('button', { name: 'Edit reminder: Matrix groom' }).click();
      await expect(dialogNamed('Edit reminder')(page)).toBeVisible();
    },
  },
  {
    id: 'S-15 empty',
    path: '/',
    session: 'account',
    two: true,
    desk: { layout: 'care' },
    ready: mainReady,
    open: async (page) => {
      await newPetTab('Care')(page);
      await expect(
        pane(page)
          .locator('.empty')
          .getByText(/^No reminders yet./),
      ).toBeVisible();
    },
  },

  // Last: it makes the account's first pet, and the states above need an account without one.
  {
    id: 'S-06 sync pending',
    path: '/',
    session: 'account',
    widths: [900, 1280],
    ready: sidebarReady,
    open: async (page) => {
      await page.context().setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      // A change made while offline is what makes the count non-zero, so this one is always made.
      await addPet(page, 'Pending');
      await page.getByRole('link', { name: 'Home', exact: true }).first().click();
      await expect(page.getByTestId('pending-count')).not.toHaveAttribute('data-count', '0');
    },
    desk: { layout: 'home' },
  },
  {
    id: 'S-31',
    path: '/',
    session: 'account',
    kind: 'overlay',
    widths: [900, 1280],
    ready: sidebarReady,
    // Unsynced changes are what make Sign out ask first, so one is made while offline.
    open: async (page) => {
      await page.context().setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await addPet(page, 'Unsynced');
      await page.getByRole('link', { name: 'Settings', exact: true }).first().click();
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(dialogNamed('You have changes that are not synced')(page)).toBeVisible();
    },
  },
  // DIS-petcare-015 F3: last in the account session, so the unseen activity it makes (the dot on
  // Momo) is in no other state. It lost-marks Momo again if the reunion state turned it off.
  {
    id: 'S-10 lost and news',
    path: '/',
    session: 'account',
    desk: { layout: 'home' },
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').filter({ hasText: 'Momo' })).toBeVisible();
    },
    open: async (page, browser) => {
      if (!newsMade.has(page)) {
        await withLink(page);
        // `S-33 reunion dialog` turned lost mode off; the news state is about a lost pet.
        if (await markLost(page).isVisible()) {
          await markLost(page).click();
          await page.getByLabel('Message for a finder').fill('Please call me');
          await page.getByRole('button', { name: 'Mark as lost', exact: true }).click();
          await expect(page.getByRole('button', { name: 'Turn off lost mode' })).toBeVisible();
          await waitSynced(page);
        }
        const path = new URL((await page.getByTestId('emergency-link').textContent()) ?? '')
          .pathname;
        await sendFinderMessage(browser, path, 'Still looking, any news?', { location: true });
        newsMade.add(page);
      }
      await page.goto('/');
      const row = page.getByTestId('pet-row').filter({ hasText: 'Momo' });
      await expect(row.getByRole('link', { name: 'Lost: open the emergency card' })).toBeVisible();
      await expect(row.locator('.ndot')).toBeVisible();
      await expect(row.locator('.news')).toContainText('Location shared');
    },
  },
  // SPEC-petcare-003 5.9.2, P1-2: the last two account states. Momo still has an unseen finder
  // message here, and "Bean" is added (first by name) so the default pet is a real choice. Both come
  // last, so no earlier account state has a second pet in its strip, list or sidebar.
  {
    id: 'S-11 news elsewhere',
    path: '/',
    session: 'account',
    two: true,
    desk: { layout: 'overview' },
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').filter({ hasText: 'Momo' })).toBeVisible();
    },
    open: async (page) => {
      const bean = page.getByTestId('pet-row').filter({ hasText: 'Bean' });
      if ((await bean.count()) === 0) {
        await addPet(page, 'Bean');
        await waitSynced(page);
        await page.getByRole('link', { name: 'Home', exact: true }).first().click();
      }
      await expect(bean).toBeVisible();
      await bean.click();
      await expect(page.getByRole('tablist')).toBeVisible();
      await expect(page.locator('.ph').getByRole('heading', { name: 'Bean' })).toBeVisible();
      // On a phone the strip holds Bean and Momo, and Momo's news is under it. From 860 px the
      // strip is hidden and the sidebar carries each pet's dot.
      const phone = (page.viewportSize()?.width ?? 0) < 860;
      const line = page.locator('.detail > .stack a.news');
      if (phone) {
        await expect(page.locator('nav.strip a')).toHaveCount(2);
        await expect(line).toHaveCount(1);
        await expect(line).toContainText('Momo: ');
      } else {
        await expect(line).toHaveCount(0);
        await expect(
          page.getByRole('complementary', { name: 'Sidebar' }).locator('.ndot'),
        ).toBeVisible();
      }
    },
  },
  // The Emergency tab (no ?pet=) opens Momo, who has news, not Bean, who is first by name. The
  // hero line and the "New" pills show, and the state is reached once the seen request is done.
  {
    id: 'S-33 news',
    path: '/',
    session: 'account',
    two: true,
    desk: { layout: 'emergency' },
    ready: async (page) => {
      const row = page.getByTestId('pet-row').filter({ hasText: 'Momo' });
      await expect(row).toBeVisible();
      await expect(row.locator('.ndot')).toBeVisible();
    },
    open: async (page) => {
      const seen = seenResponse(page);
      await page.getByRole('link', { name: 'Emergency', exact: true }).first().click();
      await expect(page).toHaveURL(/\/emergency$/);
      await expect(page.getByRole('heading', { level: 2, name: 'Momo' })).toBeVisible();
      await expect(page.locator('.emhero p.news')).toBeVisible();
      await expect(page.locator('[data-area="activity"] .pill.new').first()).toBeVisible();
      expect((await seen).status()).toBe(204);
      await expect(page.locator('.emhero p.news')).toBeVisible();
    },
  },
  // SPEC-petcare-003 5.11.6 (T3): the Appearance block on /settings, last in the account session. Neither
  // state changes the look: Choose saves the look now showing, and the offline save sends the same values.
  {
    id: 'S-25 appearance choose',
    desk: { layout: 'settings' },
    path: '/settings',
    session: 'account',
    two: true,
    ready: settingsReady,
    open: async (page) => {
      // Dawn and dusk cells already have Choose pressed (pressed follows the device's mode, 5.11.4).
      const choose = segmentGroup(page, 'Theme').getByRole('button', {
        name: 'Choose',
        exact: true,
      });
      if ((await choose.getAttribute('aria-pressed')) !== 'true') await choose.click();
      await expect(choose).toHaveAttribute('aria-pressed', 'true');
      await expect(segmentGroup(page, 'Look')).toBeVisible();
    },
  },
  // The context goes offline here; `enter` sets it online again before the next state (R-PR3-02: the
  // start-up saves are done first, shown by no pending line before the tap).
  {
    id: 'S-25 appearance offline',
    desk: { layout: 'settings' },
    path: '/settings',
    session: 'account',
    two: true,
    ready: settingsReady,
    open: async (page) => {
      const pending = page.getByText('Saved on this device. Will sync when online.');
      await expect(pending).toHaveCount(0);
      // DEF-068: the header chip is part of the fingerprint. A sync that started while online and
      // succeeds after the switch sets the chip back to Online, so go offline only when no sync is
      // running ('Online', not 'Syncing…'), and after the save prove the chip settled on Offline.
      const chip = page.getByTestId('connectivity');
      await expect(chip).toHaveText('Online');
      await page.context().setOffline(true);
      await page.getByRole('button', { name: 'Save preferences' }).click();
      await expect(pending).toBeVisible();
      await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await expect(chip).toHaveText('Offline', { timeout: 1000 });
      }).toPass({ timeout: 15_000 });
    },
  },
  // Last in the demo: ticking a task changes the order of the pets for the states after it.
  {
    id: 'S-08',
    path: '/',
    session: 'demo',
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: async (page) => {
      await page.getByTestId('task-check').first().click();
      await expect(page.locator('.toast')).toBeVisible();
    },
    desk: { layout: 'home' },
  },
  // DIS-petcare-016 G2: the grouped symptoms journal. The demo seed has no conditions or symptoms,
  // so its `open` makes an open issue with two symptoms, one symptom with no link, and a resolved
  // issue with a symptom. Before `S-10 update ready`, which stays last in the demo session.
  {
    id: 'S-44 issues',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'health' },
    ready: profile,
    open: async (page) => {
      await profileTab('Health')(page);
      const sym = pane(page).locator('[data-area="sym"]');
      const cond = pane(page).locator('[data-area="cond"]');
      const addIssue = async (name: string) => {
        await cond.getByRole('button', { name: 'Add a condition' }).click();
        const dialog = dialogNamed('Add condition')(page);
        const shortTerm = segmentGroup(dialog, 'Type').getByRole('button', {
          name: 'Short-term issue',
        });
        await shortTerm.click();
        await expect(shortTerm).toHaveAttribute('aria-pressed', 'true');
        await dialog.getByLabel('Condition name').fill(name);
        await dialog.getByRole('button', { name: 'Add condition' }).click();
        await expect(dialog).toBeHidden();
      };
      const addSymptom = async (description: string, partOf?: string) => {
        await sym.getByRole('button', { name: 'Add a symptom' }).click();
        const dialog = dialogNamed('Add symptom')(page);
        await dialog.getByLabel('What you noticed').fill(description);
        if (partOf) {
          const panel = await openPickerPanel(page, 'Part of');
          const escaped = partOf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          await panel.getByRole('option', { name: new RegExp(`^${escaped}`) }).click();
          await expect(panel).toBeHidden();
        }
        await dialog.getByRole('button', { name: 'Add symptom' }).click();
        await expect(dialog).toBeHidden();
      };
      await addIssue('Ear itch');
      await addSymptom('Scratching the left ear', 'Ear itch');
      await addSymptom('Shaking head', 'Ear itch');
      await addSymptom('Limping a little');
      await addIssue('Skin rash');
      await addSymptom('Red patch on the belly', 'Skin rash');
      await cond.getByRole('button', { name: 'Mark resolved: Skin rash' }).click();
      await expect(sym.getByRole('heading', { level: 3, name: 'Ear itch' })).toBeVisible();
      await expect(sym.getByRole('heading', { level: 3, name: 'Other symptoms' })).toBeVisible();
      await expect(sym.locator('summary').filter({ hasText: 'Resolved' })).toBeVisible();
    },
  },
  // DIS-petcare-016 G3: pets that passed away. The demo has no archived pet, so each state's own
  // steps archive Pip as "Passed away" when it is not archived yet, and S-39 only opens the
  // dialog for another pet. Before `S-10 update ready`, which stays last in the demo session.
  {
    id: 'S-10 remembered',
    path: '/',
    session: 'demo',
    desk: { layout: 'home' },
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: async (page) => {
      await passAway(page, 'Pip');
      await page.goto('/');
      await openRemembered(page);
      const row = page.getByRole('link').filter({ hasText: 'Pip' });
      await expect(row.locator('.avwrap.passed .halo')).toHaveCount(1);
      await expect(row.locator('.passed-label')).toHaveText('Passed away');
    },
  },
  {
    id: 'S-11 passed away',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'overview' },
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: async (page) => {
      await passAway(page, 'Pip');
      await page.goto('/');
      await openRemembered(page);
      await page.getByRole('link').filter({ hasText: 'Pip' }).click();
      await expect(page.locator('.ph .hrow .passed-label')).toHaveText('Passed away');
      await openDisclosure(page, 'Details');
      await expect(
        pane(page).getByText(/^Pip passed away on .+ Every record is kept\./),
      ).toBeVisible();
    },
  },
  {
    id: 'S-39 passed away',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => page.getByRole('button', { name: 'Archive pet' }),
    ready: profile,
    open: async (page) => {
      // The last of the three: it gives Pip back first, so the demo is as it was for the states
      // after it (the fingerprint of `S-10 update ready` has no Remembered group).
      await restoreIfArchived(page, 'Pip');
      await profileDetails(page);
      await page.getByRole('button', { name: 'Archive pet' }).click();
      const dialog = dialogNamed(/^Archive .+[?]$/)(page);
      await segmentGroup(dialog, 'Reason').getByRole('button', { name: 'Passed away' }).click();
      await expect(dialog.getByLabel('Date')).toBeVisible();
    },
  },
  {
    // SPEC-petcare-003 5.9.5 (P1-5): S-33 for a pet that passed away, by `?pet=` as the archived
    // banner's link opens it. It leaves Pip archived, so the state after it gives Pip back.
    id: 'S-33 passed away',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'emergency' },
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: async (page) => {
      await restoreIfArchived(page, 'Pip');
      await passAway(page, 'Pip');
      // The Remembered row links to the pet's profile, which carries its id.
      await page.goto('/');
      await openRemembered(page);
      const href = await page.getByRole('link').filter({ hasText: 'Pip' }).getAttribute('href');
      const id = new URL(href ?? '', page.url()).pathname.split('/').pop();
      await page.goto(`/emergency?pet=${id}`);
      await emergencyReady(page);
      await expect(page.locator('.emhero h2')).toHaveText('Pip');
      await expect(page.locator('.emhero .halo')).toHaveCount(1);
      await expect(page.getByText('Pip has no tag link.')).toBeVisible();
    },
  },
  // PR 2b S2 (SPEC-petcare-003 5.10.8): the picker and the nested form. None saves anything, and the
  // demo stores no form stack. Before `S-10 update ready`, which stays last in the demo session.
  {
    id: 'S-40 add, Given by open',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => pickerTrigger(page, 'Given by'),
    ready: profile,
    open: async (page) => {
      await profileOpener('Health', 'Add a vaccination', 'Add vaccination')(page);
      await openPickerPanel(page, 'Given by');
    },
  },
  {
    id: 'S-40 add, new contact',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => pickerTrigger(page, 'Given by'),
    ready: profile,
    open: async (page) => {
      await profileOpener('Health', 'Add a vaccination', 'Add vaccination')(page);
      const panel = await openPickerPanel(page, 'Given by');
      await panel.getByRole('combobox').fill('Dr Shah');
      await panel.locator('[role="option"][data-action="add"]').first().click();
      const child = dialogNamed('Add contact')(page);
      await expect(child).toBeVisible();
      // The Role the picker prefilled is Vet (SPEC-petcare-003 5.10.8).
      await expect(child.getByRole('button', { name: /^Role.*Vet/ })).toBeVisible();
    },
  },
  {
    id: 'S-42 add, picker no match',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => pickerTrigger(page, 'Vet or clinic'),
    ready: profile,
    open: async (page) => {
      await profileOpener('Health', 'Add a visit', 'Add visit', 'Vet visits')(page);
      const panel = await openPickerPanel(page, 'Vet or clinic');
      await panel.getByRole('combobox').fill('zzzz no such vet');
      await expect(panel.getByRole('option', { name: /Dr\.? Rai/ })).toHaveCount(0);
    },
  },
  // PR 2b S3 (SPEC-petcare-003 5.10.8): the multi picker For, and the form two levels deep. Neither saves anything.
  // The earlier `S-44 issues` state left issues and symptoms in the demo, so the panel lists options.
  {
    id: 'S-41 add, For open',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => pickerTrigger(page, 'For'),
    ready: profile,
    open: async (page) => {
      await profileOpener('Health', 'Add a medication', 'Add medication')(page);
      const panel = await openPickerPanel(page, 'For');
      await expect(panel.getByRole('option').first()).toBeVisible();
    },
  },
  {
    id: 'S-41 add, nested two deep',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => pickerTrigger(page, 'Part of'),
    ready: profile,
    open: async (page) => {
      await profileOpener('Health', 'Add a medication', 'Add medication')(page);
      let panel = await openPickerPanel(page, 'For');
      await panel.getByRole('combobox').fill('scabs');
      await panel
        .locator('[role="option"][data-action="add"]')
        .filter({ hasText: 'Add new symptom' })
        .click();
      await expect(dialogNamed('Add symptom')(page)).toBeVisible();
      panel = await openPickerPanel(page, 'Part of');
      await panel.getByRole('combobox').fill('Skin disease');
      await panel.locator('[role="option"][data-action="add"]').first().click();
      await expect(dialogNamed('Add condition')(page)).toBeVisible();
    },
  },
  // PR 2b S4 (SPEC-petcare-003 5.10.8): the Log sheet's Medication picker, open. It saves nothing.
  {
    id: 'S-09 medication, picker open',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: (page) => pickerTrigger(page, 'Medication'),
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: async (page) => {
      await logKind(2)(page);
      await openPickerPanel(page, 'Medication');
    },
  },
  // DIS-petcare-015 F1: the update banner. Keep it last in its session: the waiting worker stays
  // in the registration, so every state after it would load with the banner.
  {
    id: 'S-10 update ready',
    path: '/',
    session: 'demo',
    desk: { layout: 'home' },
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: async (page) => {
      // `S-33 passed away` leaves Pip archived: this state has no Remembered group.
      await restoreIfArchived(page, 'Pip');
      await page.goto('/');
      await offerUpdate(page);
    },
  },
  // Last of the demo states: they pin the clock and reset the demo, which every state after them would inherit.
  {
    id: 'S-15 meals',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'care' },
    ready: profile,
    open: mealsOpen,
  },
  {
    id: 'S-15 meal edit',
    path: '/',
    session: 'demo',
    two: true,
    desk: { layout: 'care' },
    ready: profile,
    open: async (page) => {
      await mealsOpen(page);
      await pane(page)
        .locator(".card[data-area='feeding']")
        .getByRole('button', { name: /^Edit the meal / })
        .first()
        .click();
      await expect(
        pane(page).locator(".card[data-area='feeding']").getByRole('button', { name: 'Save meal' }),
      ).toBeVisible();
    },
  },
  {
    id: 'S-09 meal, repeat',
    path: '/',
    session: 'demo',
    kind: 'overlay',
    opener: logOpener,
    ready: async (page) => {
      await expect(page.getByTestId('pet-row').first()).toBeVisible();
    },
    open: mealRepeat,
  },
];

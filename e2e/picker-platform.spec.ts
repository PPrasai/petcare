import { expect, test } from './support/test';
import type { Page } from './support/test';
import { signUp } from './support/app';

// S2.0 platform proof (SPEC-petcare-003 §5.10.3, AC-136). Kept as a regression test: the picker (S2) rests on
// these four browser behaviours. If one fails, stop and log a Discovery before more S2 work.

const WIDTHS = [390, 820, 1280] as const;

/** Puts a small modal dialog (overflow hidden) with a search input into the page, shown with showModal(). */
async function openSheet(page: Page, withPopover: boolean) {
  await page.evaluate((withPopover) => {
    const dlg = document.createElement('dialog');
    dlg.id = 'proof-dialog';
    dlg.style.cssText =
      'width:200px;height:120px;overflow:hidden;padding:8px;position:fixed;top:40px;left:20px;margin:0';
    dlg.innerHTML =
      '<input id="proof-search" aria-label="proof search" />' +
      (withPopover
        ? '<button id="proof-open" type="button">open</button>' +
          '<div id="proof-pop" popover="manual" style="position:fixed;top:60px;left:30px;width:150px;height:300px;margin:0;background:white;border:1px solid black">' +
          '<input id="proof-pop-search" aria-label="popover search" />' +
          '<button id="proof-pop-btn" type="button">pick</button></div>'
        : '');
    document.body.append(dlg);
    const w = window as unknown as { __log: string[]; __picked: number };
    w.__log = [];
    w.__picked = 0;
    for (const name of ['cancel', 'close']) dlg.addEventListener(name, () => w.__log.push(name));
    document.getElementById('proof-pop-btn')?.addEventListener('click', () => (w.__picked += 1));
    dlg.showModal();
    if (withPopover) (document.getElementById('proof-pop') as HTMLElement).showPopover();
  }, withPopover);
  await expect(page.locator('#proof-dialog')).toHaveJSProperty('open', true);
}

test('S2.0: a popover in a modal dialog, Escape, same-URL history and cancel behave as the form stack assumes', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signUp(page, 'proof');

  /** Each case starts from a fresh load of the routed form, with no sheet left from an earlier case. */
  const fresh = async (width: number) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/pets/new');
    await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
  };

  for (const width of WIDTHS) {
    await test.step(`(a) a popover in a modal dialog shows above it, takes clicks and focus, is not clipped at ${width}`, async () => {
      await fresh(width);
      await openSheet(page, true);

      const pop = page.locator('#proof-pop');
      await expect(pop).toBeVisible();
      expect(await pop.evaluate((el) => el.matches(':popover-open'))).toBe(true);

      // Not clipped: it reaches below the dialog's own box (dialog is 120px tall, overflow hidden), and the
      // hit test at its lowest visible point lands inside the popover.
      const geometry = await page.evaluate(() => {
        const d = (document.getElementById('proof-dialog') as HTMLElement).getBoundingClientRect();
        const p = (document.getElementById('proof-pop') as HTMLElement).getBoundingClientRect();
        const probe = document.elementFromPoint(p.left + 10, d.bottom + 100);
        return {
          dialogBottom: d.bottom,
          popBottom: p.bottom,
          probeInPopover: !!probe?.closest('#proof-pop'),
          topInPopover: !!document.elementFromPoint(p.left + 10, p.top + 4)?.closest('#proof-pop'),
        };
      });
      expect(geometry.popBottom).toBeGreaterThan(geometry.dialogBottom + 100);
      expect(geometry.probeInPopover).toBe(true);
      expect(geometry.topInPopover).toBe(true);

      // Takes focus and clicks (not inert).
      await page.locator('#proof-pop-search').click();
      await expect(page.locator('#proof-pop-search')).toBeFocused();
      await page.locator('#proof-pop-btn').click();
      expect(await page.evaluate(() => (window as unknown as { __picked: number }).__picked)).toBe(
        1,
      );
      // The part below the dialog's box takes a click too (proves it is not clipped for pointer input).
      const lowPoint = await page.evaluate(() => {
        const d = (document.getElementById('proof-dialog') as HTMLElement).getBoundingClientRect();
        const p = (document.getElementById('proof-pop') as HTMLElement).getBoundingClientRect();
        return { x: p.left + 10, y: d.bottom + 100 };
      });
      await page.mouse.click(lowPoint.x, lowPoint.y);
      await expect(page.locator('#proof-dialog')).toHaveJSProperty('open', true);
    });
  }

  await test.step('(b) Escape in the popover search, prevented and stopped on keydown, leaves the dialog open', async () => {
    await fresh(1280);
    await openSheet(page, true);
    await page.evaluate(() => {
      (document.getElementById('proof-pop-search') as HTMLElement).addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
          }
        },
      );
    });
    await page.locator('#proof-pop-search').click();
    await expect(page.locator('#proof-pop-search')).toBeFocused();
    await page.keyboard.press('Escape');
    // Proof the keydown was handled: the dialog is still open and neither event fired.
    await expect(page.locator('#proof-dialog')).toHaveJSProperty('open', true);
    expect(await page.evaluate(() => (window as unknown as { __log: string[] }).__log)).toEqual([]);
  });
  await test.step('(c) a same-URL history entry with { formStack }, then goBack, fires popstate and does not remount the page', async () => {
    await fresh(1280);
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('Mochi');
    await expect(name).toHaveValue('Mochi');
    const urlBefore = page.url();

    // The router's history patches window.history.pushState (so a push here IS a router history push).
    expect(await page.evaluate(() => /native code/.test(window.history.pushState.toString()))).toBe(
      false,
    );
    await page.evaluate(() => {
      const w = window as unknown as { __node: Element; __pops: number };
      const label = Array.from(document.querySelectorAll('label')).find((l) =>
        l.textContent?.trim().startsWith('Name'),
      );
      w.__node = label?.control as Element;
      w.__pops = 0;
      window.addEventListener('popstate', () => (w.__pops += 1));
    });
    const stateBefore = await page.evaluate(() => {
      window.history.pushState(
        { ...window.history.state, formStack: 'sheet-1' },
        '',
        location.href,
      );
      return window.history.state as { formStack?: string };
    });
    expect(stateBefore.formStack).toBe('sheet-1');
    expect(page.url()).toBe(urlBefore);

    await page.goBack();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __pops: number }).__pops))
      .toBe(1);
    expect(page.url()).toBe(urlBefore);
    expect(
      await page.evaluate(() => {
        const w = window as unknown as { __node: Element };
        const label = Array.from(document.querySelectorAll('label')).find((l) =>
          l.textContent?.trim().startsWith('Name'),
        );
        return label?.control === w.__node && w.__node.isConnected;
      }),
    ).toBe(true);
    await expect(name).toHaveValue('Mochi');
  });
  await test.step('(d) after typing in a sheet, a prevented cancel keeps the dialog open, twice; without typing a prevented cancel may close it', async () => {
    await fresh(1280);
    await openSheet(page, false);
    await page.evaluate(() => {
      const w = window as unknown as { __cancels: number };
      w.__cancels = 0;
      (document.getElementById('proof-dialog') as HTMLElement).addEventListener('cancel', (e) => {
        w.__cancels += 1;
        e.preventDefault();
      });
    });
    const cancels = () =>
      page.evaluate(() => (window as unknown as { __cancels: number }).__cancels);

    await page.locator('#proof-search').click();
    await page.keyboard.type('abc');
    await expect(page.locator('#proof-search')).toHaveValue('abc');

    await page.keyboard.press('Escape');
    await expect.poll(cancels).toBe(1);
    await expect(page.locator('#proof-dialog')).toHaveJSProperty('open', true);

    await page.keyboard.press('Escape');
    await expect.poll(cancels).toBe(2);
    await expect(page.locator('#proof-dialog')).toHaveJSProperty('open', true);

    // Fresh sheet, no typing: the browser may still close it despite the prevented cancel; if so, close fires.
    await page.evaluate(() => (document.getElementById('proof-dialog') as HTMLElement).remove());
    await openSheet(page, false);
    await page.evaluate(() => {
      (document.getElementById('proof-dialog') as HTMLElement).addEventListener('cancel', (e) =>
        e.preventDefault(),
      );
    });
    await page.keyboard.press('Escape');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const open = (document.getElementById('proof-dialog') as HTMLDialogElement).open;
          const log = (window as unknown as { __log: string[] }).__log;
          return open || log.includes('close');
        }),
      )
      .toBe(true);
  });
});

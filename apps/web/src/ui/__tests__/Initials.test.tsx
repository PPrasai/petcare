// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Initials } from '../Initials';

afterEach(cleanup);

describe('Initials', () => {
  it('shows the first letters of the first two words, hidden from screen readers', () => {
    const { container } = render(<Initials name="maya chen patel" seed="u1" />);
    const ini = container.querySelector('span.ini');
    expect(ini?.textContent).toBe('MC');
    expect(ini?.getAttribute('aria-hidden')).toBe('true');
  });

  it('takes letters and digits only: a word in brackets or a mark is not an initial (DEF-016)', () => {
    const text = (name: string) =>
      render(<Initials name={name} seed="u1" />).container.querySelector('span.ini')?.textContent;
    expect(text('Alex (demo)')).toBe('A');
    expect(text('"Sam" O’Neil')).toBe('SO');
    expect(text('— Jo -')).toBe('J');
    expect(text('élodie 2nd')).toBe('É2');
  });

  it('takes the same colour for the same seed', () => {
    const colour = (seed: string) =>
      render(<Initials name="Sam" seed={seed} />).container.querySelector<HTMLElement>('.ini')
        ?.style.cssText;
    expect(colour('same')).toBe(colour('same'));
    expect(colour('same')).toContain('--c');
  });
});

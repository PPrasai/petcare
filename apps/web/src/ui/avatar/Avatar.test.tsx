// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Avatar } from './Avatar';

afterEach(cleanup);

const base = { petId: 'p1', species: 'dog' };

// QA-52 (b), SPEC-petcare-003 5.7.1: the lost flag of the avatar.
describe('Avatar lost flag', () => {
  it('draws no flag by default', () => {
    const { container } = render(<Avatar {...base} size={56} />);
    expect(container.querySelector('.avwrap.lost')).toBeNull();
    expect(container.querySelector('.avtag')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('adds the lost class, the LOST tag (hidden from readers) and the hidden text from 44 px', () => {
    const { container } = render(<Avatar {...base} size={44} lost />);
    expect(container.querySelector('.avwrap')?.classList.contains('lost')).toBe(true);
    const tag = container.querySelector('.av > b.avtag');
    expect(tag?.textContent).toBe('LOST');
    expect(tag?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.av > span.vh')?.textContent).toBe('Lost');
  });

  it('keeps the ring and the hidden text, but no tag, under 44 px', () => {
    const { container } = render(<Avatar {...base} size={43} lost />);
    expect(container.querySelector('.avwrap.lost')).not.toBeNull();
    expect(container.querySelector('.avtag')).toBeNull();
    expect(container.querySelector('span.vh')?.textContent).toBe('Lost');
  });

  it('marks a badge or a care dot, so the LOST text can move clear of it', () => {
    const plain = render(<Avatar {...base} size={96} lost />).container;
    expect(plain.querySelector('.avwrap.hasbadge, .avwrap.hasdot')).toBeNull();
    cleanup();
    const withBadge = render(<Avatar {...base} size={96} lost badge={<i />} />).container;
    expect(withBadge.querySelector('.avwrap.hasbadge')).not.toBeNull();
    cleanup();
    const withDot = render(<Avatar {...base} size={44} lost dot="ok" />).container;
    expect(withDot.querySelector('.avwrap.hasdot')).not.toBeNull();
  });
});

// QA-52 (b), SPEC-petcare-003 5.7.1: the new-activity dot.
describe('Avatar fresh flag', () => {
  it('draws no dot by default', () => {
    const { container } = render(<Avatar {...base} size={56} />);
    expect(container.querySelector('.ndot')).toBeNull();
  });

  it('adds the dot (hidden from readers) and the hidden text', () => {
    const { container } = render(<Avatar {...base} size={56} fresh />);
    const dot = container.querySelector('.avwrap > i.ndot');
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
    expect(dot?.classList.contains('small')).toBe(false);
    expect(container.querySelector('.av > span.vh')?.textContent).toBe('New tag activity');
    expect(container.querySelector('.avwrap.lost')).toBeNull();
  });

  it('is small under 32 px, and can sit with the lost flag and the care dot', () => {
    const small = render(<Avatar {...base} size={30} fresh lost />).container;
    expect(small.querySelector('.ndot.small')).not.toBeNull();
    expect(small.querySelector('.avwrap.lost')).not.toBeNull();
    cleanup();
    const both = render(<Avatar {...base} size={56} fresh dot="ok" />).container;
    expect(both.querySelector('.sdot')).not.toBeNull();
    expect(both.querySelector('.ndot')).not.toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from '../SegmentedControl';

afterEach(cleanup);

const options = [
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
];

describe('SegmentedControl', () => {
  it('is a named group whose pressed button is announced', () => {
    render(<SegmentedControl label="Period" options={options} value="year" onChange={() => {}} />);
    const group = screen.getByRole('group', { name: 'Period' });
    expect(group.className).toBe('seg');
    expect(screen.getByRole('button', { name: 'This year' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'This month' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('reports a choice on click and moves focus with the arrow keys', () => {
    const onChange = vi.fn();
    render(<SegmentedControl label="Period" options={options} value="month" onChange={onChange} />);
    const month = screen.getByRole('button', { name: 'This month' });
    const year = screen.getByRole('button', { name: 'This year' });
    fireEvent.click(year);
    expect(onChange).toHaveBeenCalledWith('year');
    month.focus();
    fireEvent.keyDown(month, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(year);
    fireEvent.keyDown(year, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(month);
  });
});

describe('SegmentedControl as a field (SPEC-petcare-003 5.10.6)', () => {
  it('S5-1: a segmented field is named by its visible label, arrows move, Space and Enter select', () => {
    const onChange = vi.fn();
    render(
      <div className="fld">
        <span className="label" id="sev-label">
          Severity
        </span>
        <SegmentedControl
          labelledBy="sev-label"
          options={options}
          value="month"
          onChange={onChange}
        />
      </div>,
    );
    const group = screen.getByRole('group', { name: 'Severity' });
    expect(group.getAttribute('aria-labelledby')).toBe('sev-label');
    expect(group.hasAttribute('aria-label')).toBe(false);
    const month = screen.getByRole('button', { name: 'This month' });
    const year = screen.getByRole('button', { name: 'This year' });
    month.focus();
    fireEvent.keyDown(month, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(year);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(year, { key: ' ' });
    expect(onChange).toHaveBeenLastCalledWith('year');
    fireEvent.keyDown(month, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('month');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('marks its first button invalid, with the error beside it, for S5-5', () => {
    render(
      <SegmentedControl
        label="Period"
        options={options}
        value=""
        onChange={() => {}}
        error="Pick one"
      />,
    );
    const first = screen.getByRole('button', { name: 'This month' });
    expect(first.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('button', { name: 'This year' }).hasAttribute('aria-invalid')).toBe(
      false,
    );
    expect(screen.getByText('Pick one').getAttribute('role')).toBe('alert');
    expect(first.getAttribute('aria-describedby')).toBe(screen.getByText('Pick one').id);
    first.focus();
    expect(document.querySelector<HTMLElement>('[aria-invalid="true"]')).toBe(
      document.activeElement,
    );
  });

  it('S5-3: an unknown stored value shows as Other, is kept until another is picked, and never crashes', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl label="Period" options={options} value="legacy" onChange={onChange} />,
    );
    const other = screen.getByRole('button', { name: 'Other' });
    expect(other.getAttribute('aria-pressed')).toBe('true');
    expect(other.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: 'This month' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    fireEvent.click(other);
    fireEvent.keyDown(other, { key: 'Enter' });
    fireEvent.keyDown(other, { key: ' ' });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'This year' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('year');
  });

  it('shows no Other for an empty or known value', () => {
    const { rerender } = render(
      <SegmentedControl label="Period" options={options} value="" onChange={() => {}} />,
    );
    expect(screen.queryByRole('button', { name: 'Other' })).toBeNull();
    rerender(
      <SegmentedControl label="Period" options={options} value="year" onChange={() => {}} />,
    );
    expect(screen.queryByRole('button', { name: 'Other' })).toBeNull();
  });

  it('marks each option with its value, the unknown Other with none', () => {
    const { rerender } = render(
      <SegmentedControl label="Period" options={options} value="year" onChange={() => {}} />,
    );
    expect(screen.getByRole('button', { name: 'This month' }).getAttribute('data-value')).toBe(
      'month',
    );
    rerender(<SegmentedControl label="Period" options={options} value="odd" onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Other' }).hasAttribute('data-value')).toBe(false);
  });

  it('disables every button, the unknown Other included, and keeps their names', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Period"
        options={options}
        value="odd"
        onChange={onChange}
        disabled
      />,
    );
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(3);
    expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    for (const b of buttons) fireEvent.click(b);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('T3-1: describedBy sets aria-describedby and keeps the name', () => {
    render(
      <div className="fld">
        <span className="label" id="theme-label">
          Theme
        </span>
        <SegmentedControl
          labelledBy="theme-label"
          describedBy="theme-hint"
          options={options}
          value="month"
          onChange={() => {}}
        />
        <p id="theme-hint">Now Dusk.</p>
      </div>,
    );
    const group = screen.getByRole('group', { name: 'Theme' });
    expect(group.getAttribute('aria-describedby')).toBe('theme-hint');
    expect(group.getAttribute('aria-labelledby')).toBe('theme-label');
    cleanup();
    render(<SegmentedControl label="Period" options={options} value="" onChange={() => {}} />);
    expect(screen.getByRole('group', { name: 'Period' }).hasAttribute('aria-describedby')).toBe(
      false,
    );
  });
});

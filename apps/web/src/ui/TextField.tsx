import { useId } from 'react';
import type { InputHTMLAttributes, ReactNode, Ref } from 'react';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  error?: string | undefined;
  /** A control drawn inside the input's right edge, such as a show-password button. */
  after?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

/** A labelled input. The label is always visible; an error is announced and linked. */
export function TextField({ label, error, after, className = '', ...rest }: TextFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const input = (
    <input
      id={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      className={className}
      {...rest}
    />
  );
  return (
    <div className="fld">
      <label htmlFor={id} className="label">
        {label}
      </label>
      {after ? (
        <div className="fldin">
          {input}
          {after}
        </div>
      ) : (
        input
      )}
      {error ? (
        <p id={errorId} role="alert" className="err">
          {error}
        </p>
      ) : null}
    </div>
  );
}

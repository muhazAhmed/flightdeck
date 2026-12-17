import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * Form primitives for the inspector. One family, so the per-kind forms read as a list of fields and
 * not as markup. Every one is controlled from the config it is given: the editor autosaves, and local
 * state here would be a second copy that could drift from what is saved.
 */

const CONTROL =
  'w-full rounded-control border border-border-default bg-surface-1 px-2.5 py-1.5 text-[13px] text-text-primary ' +
  'placeholder:text-text-muted focus:border-accent-bright focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-subtle';

interface FieldFrameProps {
  id: string;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}

function Field({ id, label, hint, children }: FieldFrameProps) {
  return (
    <div className="flex flex-col gap-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {hint ? <p className="text-[12px] leading-snug text-text-muted">{hint}</p> : null}
    </div>
  );
}

export function FieldLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="text-[12px] font-medium text-text-secondary">
      {children}
    </label>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: ReactNode;
  type?: 'text' | 'password';
  mono?: boolean;
  maxLength?: number;
}

export function TextField({ label, value, onChange, placeholder, hint, type = 'text', mono, maxLength }: TextFieldProps) {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint}>
      <input
        id={id}
        type={type}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        // A password field must not be autofilled with the user's own login.
        autoComplete={type === 'password' ? 'new-password' : 'off'}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        className={`${CONTROL} ${mono ? 'font-mono text-[12.5px]' : ''}`}
      />
    </Field>
  );
}

interface TextAreaProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: ReactNode;
  maxLength?: number;
  mono?: boolean;
  minRows?: number;
}

/** Grows with its content up to a cap, so a long prompt never needs an inner scrollbar to be read
 *  but one runaway paste cannot push the rest of the panel off screen. */
const MAX_GROW_PX = 320;

export function TextArea({ label, value, onChange, placeholder, hint, maxLength, mono, minRows = 3 }: TextAreaProps) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_GROW_PX)}px`;
  }, [value]);

  return (
    <Field id={id} label={label} hint={hint}>
      <textarea
        ref={ref}
        id={id}
        rows={minRows}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        className={`${CONTROL} resize-none overflow-y-auto leading-snug ${mono ? 'font-mono text-[12.5px]' : ''}`}
      />
      {maxLength ? (
        <span className="self-end text-[11px] tabular-nums text-text-muted">
          {value.length} / {maxLength}
        </span>
      ) : null}
    </Field>
  );
}

interface SelectFieldProps<T extends string> {
  label: string;
  value: T | '';
  onChange: (value: T) => void;
  options: { value: T | ''; label: string }[];
  hint?: ReactNode;
}

export function SelectField<T extends string>({ label, value, onChange, options, hint }: SelectFieldProps<T>) {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint}>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)} className={CONTROL}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** A quiet explanatory paragraph under a form. */
export function Note({ children }: { children: ReactNode }) {
  return <p className="text-[12px] leading-snug text-text-muted">{children}</p>;
}

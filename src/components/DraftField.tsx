import { useState } from 'react';

interface GrowingTextProps {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  placeholder?: string;
  ariaLabel: string;
  className?: string;
  /** For titles: wraps when long, but Enter finishes instead of starting a new line */
  oneParagraph?: boolean;
}

/** A text box with no frame that is always as tall as its text. */
export function GrowingText({
  value,
  onChange,
  onBlur,
  placeholder,
  ariaLabel,
  className = '',
  oneParagraph = false,
}: GrowingTextProps) {
  return (
    <div className={`grow-text ${className}`} data-value={value || placeholder}>
      <textarea
        rows={1}
        value={value}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onChange={(e) =>
          onChange(oneParagraph ? e.target.value.replace(/\s*\n\s*/g, ' ') : e.target.value)
        }
        onKeyDown={(e) => {
          if (oneParagraph && e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={onBlur}
      />
    </div>
  );
}

interface DraftFieldProps {
  value: string;
  onCommit: (value: string) => void;
  className?: string;
  placeholder?: string;
  ariaLabel: string;
  oneParagraph?: boolean;
}

/**
 * Keeps typing local and reports it on blur, so each keystroke redraws one field and not the
 * whole page. Give it a `key` that changes when the saved value should replace the draft.
 */
export function DraftField({ value, onCommit, ...text }: DraftFieldProps) {
  const [draft, setDraft] = useState(value);
  return (
    <GrowingText
      {...text}
      value={draft}
      onChange={setDraft}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
    />
  );
}

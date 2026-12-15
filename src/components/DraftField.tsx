import { useState } from 'react';

interface DraftFieldProps {
  value: string;
  onCommit: (value: string) => void;
  multiline?: boolean;
  rows?: number;
  className: string;
  placeholder?: string;
  ariaLabel?: string;
}

/**
 * Keeps typing local and reports it on blur, so each keystroke redraws one field and not the
 * whole page. Give it a `key` that changes when the saved value should replace the draft.
 */
export function DraftField({
  value,
  onCommit,
  multiline = false,
  rows,
  className,
  placeholder,
  ariaLabel,
}: DraftFieldProps) {
  const [draft, setDraft] = useState(value);
  const shared = {
    value: draft,
    onBlur: () => {
      if (draft !== value) onCommit(draft);
    },
    placeholder,
    'aria-label': ariaLabel,
    className,
  };
  return multiline ? (
    <textarea rows={rows} onChange={(e) => setDraft(e.target.value)} {...shared} />
  ) : (
    <input type="text" onChange={(e) => setDraft(e.target.value)} {...shared} />
  );
}

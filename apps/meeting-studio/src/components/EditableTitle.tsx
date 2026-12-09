import { useEffect, useRef, useState } from 'react';
import { PencilIcon } from './Icons';

interface EditableTitleProps {
  value: string;
  onSave: (nextTitle: string) => Promise<void> | void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}

export function EditableTitle({
  value,
  onSave,
  disabled = false,
  placeholder = 'ชื่อการประชุม...',
  ariaLabel = 'แก้ไขชื่อการประชุม',
}: EditableTitleProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!editing) return;
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [editing]);

  const enterEditMode = () => {
    if (disabled) return;
    skipBlurCommitRef.current = false;
    setDraft(value);
    setEditing(true);
  };

  const cancelEdit = () => {
    skipBlurCommitRef.current = true;
    setDraft(value);
    setEditing(false);
  };

  const commitEdit = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (!trimmed || trimmed === value.trim()) {
      setDraft(value);
      return;
    }
    void onSave(trimmed);
  };

  if (editing) {
    return (
      <div className="ms-doc-heading-wrap">
        <input
          ref={inputRef}
          type="text"
          aria-label={ariaLabel}
          className="ms-doc-heading-input"
          value={draft}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelEdit();
              return;
            }
            if (e.key === 'Enter') {
              if (isComposingRef.current || e.nativeEvent.isComposing) return;
              e.preventDefault();
              skipBlurCommitRef.current = true;
              commitEdit();
            }
          }}
          onBlur={() => {
            if (skipBlurCommitRef.current) {
              skipBlurCommitRef.current = false;
              return;
            }
            commitEdit();
          }}
        />
      </div>
    );
  }

  return (
    <h2 className="ms-doc-heading ms-doc-heading-wrap">
      <button
        type="button"
        className="ms-doc-heading-btn"
        disabled={disabled}
        title="คลิกเพื่อแก้ไขชื่อการประชุม"
        aria-label={`${ariaLabel}: ${value}`}
        onClick={enterEditMode}
      >
        <span className="ms-doc-heading-text">{value}</span>
        <span className="ms-doc-heading-edit-icon" aria-hidden="true">
          <PencilIcon size={14} />
        </span>
      </button>
    </h2>
  );
}

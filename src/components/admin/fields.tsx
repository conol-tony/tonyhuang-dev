import { useEffect, useState, type ReactNode } from 'react';
import { uploadImage } from './client';

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  multiline?: boolean;
  type?: string;
}

export function Field({ label, value, onChange, hint, multiline, type = 'text' }: FieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      {multiline ? (
        <textarea rows={3} value={value} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input type={type} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
      {hint && <small className="hint">{hint}</small>}
    </label>
  );
}

export function ImageField({ label, value, onChange }: Pick<FieldProps, 'label' | 'value' | 'onChange'>) {
  const [message, setMessage] = useState('');
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setMessage('Uploading…');
    try {
      onChange(await uploadImage(file));
      setMessage('');
    } catch (error) {
      setMessage((error as Error).message);
    }
  };
  return (
    <div className="field">
      <Field label={label} value={value} onChange={onChange} />
      {value && <img className="image-preview" src={value} alt="" />}
      <label className="button file-button">
        Upload image
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </label>
      {message && (
        <small className="hint" role="status">
          {message}
        </small>
      )}
    </div>
  );
}

export const parseTags = (value: string) => value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);

/** Asks before leaving the page while there are unsaved changes. */
export function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);
}

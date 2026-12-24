import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { uploadImage } from './client';
import { editorSchema } from './schema';

interface Props {
  /** BlockNote JSON; only read when the editor mounts. */
  initialJson: string;
  onChange: (blocks: unknown[]) => void;
}

export default function BlockEditor({ initialJson, onChange }: Props) {
  const editor = useCreateBlockNote({
    schema: editorSchema,
    initialContent: initialJson === '[]' ? undefined : JSON.parse(initialJson),
    uploadFile: uploadImage,
  });
  return (
    <BlockNoteView
      editor={editor}
      theme="light"
      className="block-editor"
      onChange={() => onChange(editor.document)}
    />
  );
}

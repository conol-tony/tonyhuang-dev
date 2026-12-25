import {
  FormattingToolbar,
  FormattingToolbarController,
  getFormattingToolbarItems,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useEditorState,
} from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { useEffect, useState } from 'react';
import { uploadImage } from './client';
import { editorSchema } from './schema';

interface Props {
  /** BlockNote JSON; only read when the editor mounts. Change the component's key to load another document. */
  initialJson: string;
  onChange: (blocks: unknown[]) => void;
}

type Editor = typeof editorSchema.BlockNoteEditor;

/** Edits the alt text of the selected image, separately from its visible caption. */
function AltTextButton() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor() as unknown as Editor;
  const block = useEditorState({
    editor,
    selector: ({ editor }) => {
      const selected = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
      return editor.isEditable && selected.length === 1 && selected[0].type === 'image' ? selected[0] : undefined;
    },
  });
  const [alt, setAlt] = useState('');
  useEffect(() => setAlt(block?.type === 'image' ? block.props.alt : ''), [block]);
  if (block?.type !== 'image') return null;
  const { decorative } = block.props;
  const missing = !decorative && !block.props.alt && !block.props.caption;

  return (
    <Components.Generic.Popover.Root>
      <Components.Generic.Popover.Trigger>
        <Components.FormattingToolbar.Button
          className={`bn-button alt-button${missing ? ' missing' : ''}`}
          label="Alt text"
          mainTooltip={missing ? 'Alt text (missing)' : 'Alt text'}
          icon={<span aria-hidden="true">Alt</span>}
        />
      </Components.Generic.Popover.Trigger>
      <Components.Generic.Popover.Content className="bn-popover-content bn-form-popover alt-popover" variant="form-popover">
        <label className="field">
          <span>Alt text</span>
          <input
            value={alt}
            disabled={decorative}
            placeholder="What the image shows"
            autoFocus
            onChange={(event) => setAlt(event.target.value)}
            onBlur={() => editor.updateBlock(block.id, { props: { alt: alt.trim() } })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              editor.updateBlock(block.id, { props: { alt: alt.trim() } });
            }}
          />
        </label>
        <label className="check-field">
          <input
            type="checkbox"
            checked={decorative}
            onChange={(event) => editor.updateBlock(block.id, { props: { decorative: event.target.checked } })}
          />
          Decorative, no description needed
        </label>
        <small className="hint">Without alt text, the caption is read instead.</small>
      </Components.Generic.Popover.Content>
    </Components.Generic.Popover.Root>
  );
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
      formattingToolbar={false}
      onChange={() => onChange(editor.document)}
    >
      <FormattingToolbarController
        formattingToolbar={() => (
          <FormattingToolbar>
            {[
              ...getFormattingToolbarItems().filter((item) => item.key !== 'fileRenameButton' && item.key !== 'fileDownloadButton'),
              <AltTextButton key="altTextButton" />,
            ]}
          </FormattingToolbar>
        )}
      />
    </BlockNoteView>
  );
}

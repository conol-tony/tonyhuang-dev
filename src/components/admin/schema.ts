import { codeBlockOptions } from '@blocknote/code-block';
import { BlockNoteSchema, createCodeBlockSpec, defaultBlockSpecs } from '@blocknote/core';

// Uploads are images only, so BlockNote's video, audio and file blocks are left out.
const { video, audio, file, ...blockSpecs } = defaultBlockSpecs;

/** Every block type here needs a case in src/lib/render.ts. */
export const editorSchema = BlockNoteSchema.create({
  blockSpecs: { ...blockSpecs, codeBlock: createCodeBlockSpec(codeBlockOptions) },
});

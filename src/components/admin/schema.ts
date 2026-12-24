import { codeBlockOptions } from '@blocknote/code-block';
import { BlockNoteSchema, createCodeBlockSpec, defaultBlockSpecs } from '@blocknote/core';

// Uploads are images only, so BlockNote's video, audio and file blocks are left out.
const { video, audio, file, ...blockSpecs } = defaultBlockSpecs;

const codeBlock = createCodeBlockSpec(codeBlockOptions);

/**
 * Typing "``` " makes a code block, but BlockNote 0.47 also resets its (already
 * empty) content, which throws the cursor into the next block. Leaving `content`
 * out of the replacement keeps the cursor inside.
 */
function keepCursorInside(extension: any): any {
  if (typeof extension === 'function') return (context: any) => keepCursorInside(extension(context));
  if (!extension.inputRules) return extension;
  return {
    ...extension,
    inputRules: extension.inputRules.map((rule: any) => ({
      ...rule,
      replace: (args: any) => {
        const { content, ...block } = rule.replace(args);
        return block;
      },
    })),
  };
}

/** Every block type here needs a case in src/lib/render.ts. */
export const editorSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...blockSpecs,
    codeBlock: { ...codeBlock, extensions: codeBlock.extensions?.map(keepCursorInside) },
  },
});

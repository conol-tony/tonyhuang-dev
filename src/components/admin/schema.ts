import { codeBlockOptions } from '@blocknote/code-block';
import {
  BlockNoteSchema,
  createBlockConfig,
  createBlockSpec,
  createCodeBlockSpec,
  createImageBlockConfig,
  defaultBlockSpecs,
  imageParse,
  imageRender,
  imageToExternalHTML,
} from '@blocknote/core';

// Uploads are images only, so BlockNote's video, audio and file blocks are left out.
const { video, audio, file, image: _image, ...blockSpecs } = defaultBlockSpecs;

// Published code is not highlighted, so the editor does not highlight either: what you see is what readers get.
const { createHighlighter: _highlighter, ...plainCode } = codeBlockOptions;
const codeBlock = createCodeBlockSpec(plainCode);

/**
 * BlockNote's image with its own alt text. The caption is shown to everyone; `alt` is read
 * to people who cannot see the image, and `decorative` says there is nothing to read.
 */
const baseImage = createImageBlockConfig({});
const imageConfig = createBlockConfig(
  () =>
    ({
      ...baseImage,
      propSchema: { ...baseImage.propSchema, alt: { default: '' as const }, decorative: { default: false } },
    }) as const,
);
const image = createBlockSpec(imageConfig, () => ({
  meta: { fileBlockAccept: ['image/*'] },
  parse: imageParse() as any,
  render: imageRender() as any,
  toExternalHTML: imageToExternalHTML() as any,
  runsBefore: ['file'],
}));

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
    image: image(),
    codeBlock: { ...codeBlock, extensions: codeBlock.extensions?.map(keepCursorInside) },
  },
});

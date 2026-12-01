/**
 * The CSS properties copied into a window snapshot. modern-screenshot otherwise walks all ~400
 * computed properties of every node; this visual subset is what a 500 ms genie can show, and
 * it makes cloning several times faster.
 */
export const SNAPSHOT_STYLE_PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'float', 'clear',
  'box-sizing', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'overflow-x', 'overflow-y', 'visibility', 'opacity', 'transform', 'transform-origin',
  'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'order',
  'justify-content', 'align-items', 'align-self', 'align-content', 'justify-items', 'justify-self',
  'row-gap', 'column-gap',
  'grid-template-columns', 'grid-template-rows', 'grid-template-areas', 'grid-auto-flow',
  'grid-auto-columns', 'grid-auto-rows', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end',
  'color', 'background-color', 'background-image', 'background-size', 'background-position',
  'background-repeat', 'background-clip', 'background-origin',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius',
  'border-collapse', 'border-spacing', 'table-layout', 'vertical-align',
  'outline-style', 'outline-width', 'outline-color', 'outline-offset',
  'box-shadow', 'filter', 'mix-blend-mode', 'clip-path', 'object-fit', 'object-position',
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant-numeric', 'line-height',
  'letter-spacing', 'word-spacing', 'text-align', 'text-decoration-line', 'text-decoration-color',
  'text-transform', 'text-overflow', 'text-shadow', 'text-indent', 'white-space', 'word-break',
  'overflow-wrap', '-webkit-line-clamp', '-webkit-box-orient', 'list-style-type', 'fill', 'stroke',
  'stroke-width', 'aspect-ratio', 'content',
];

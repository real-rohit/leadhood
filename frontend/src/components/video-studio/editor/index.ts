/** Video Studio timeline editor: see README.md. */
export { StudioEditor, newClipId } from './StudioEditor';
export { PreviewPlayer } from './PreviewPlayer';
export { TimelineView } from './TimelineView';
export * from './timeline.types';
export * from './editor.types';
export {
  timelineReducer,
  type TimelineAction,
  type ClipRef,
  type TrackKind,
} from './timelineReducer';
export { MOCK_TIMELINE, mockMediaResolver } from './mockTimeline';

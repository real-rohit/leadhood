/** Window and app transitions for Desktop mode (beta). See README.md. */
import './window-fx.css';

export { windowFx, lastFxStats, type FxResult, type FxStats, type BounceHandle, type WindowFx, type Rect } from './windowFx';
export { MissionControl, useMissionControlShortcut, type MissionControlApp } from './MissionControl';
export { WindowFxSetting } from './WindowFxSetting';
export {
  useWindowFxSetting,
  setMinimizeEffect,
  readMinimizeEffect,
  resolvedMinimizeEffect,
  fxProfile,
  forceFxProfile,
  isLowEndDevice,
  type MinimizeEffect,
  type FxProfile,
} from './profile';
export { prepare as prepareSnapshot, dropSnapshot, setSnapshotOverride } from './snapshot';

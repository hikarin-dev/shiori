// Developer mode as React reads it (app/js/dev-mode.js): drawn again when it is turned on or off.
import { useSyncExternalStore } from 'react';
import { devMode, onDevMode } from '@lib/dev-mode.js';

export const useDevMode = () => useSyncExternalStore(onDevMode, devMode, () => false);

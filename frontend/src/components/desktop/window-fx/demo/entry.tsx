/** Bench entry (bundled by tests/desktop-os/window-fx.spec.ts, never by Next). */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider, createTheme } from '@mantine/core';
import '@mantine/core/styles.css';
import { mantineColors, primaryColor, primaryShade, color } from '@/theme/tokens.generated';
import '@/theme/tokens.generated.css';
import { FxDemo } from './FxDemo';

const theme = createTheme({ primaryColor, primaryShade, colors: mantineColors, white: color.bg.card, black: color.text.primary });

createRoot(document.getElementById('root')!).render(
  <MantineProvider theme={theme}>
    <FxDemo />
  </MantineProvider>,
);

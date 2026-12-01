'use client';

import React, { useEffect, useState } from 'react';
import { onSocketReconnect } from '@/utils/socket';
import { QueryClientProvider } from '@tanstack/react-query';
import { getQueryClient } from '@/utils/query-client';
import { MantineProvider, createTheme, type CSSVariablesResolver } from '@mantine/core';
import { DatesProvider } from '@mantine/dates';
import { Notifications } from '@mantine/notifications';
import { ConfirmHost } from '@/components/common/ConfirmHost';
import { TIME_PICKER_NO_KEYBOARD } from '@/utils/native-date-input';
import {
  color,
  cssVar,
  fontFamily,
  fontWeight,
  mantineColors,
  primaryColor,
  primaryShade,
  radius,
  shadows,
} from '@/theme/tokens.generated';
import '@mantine/dates/styles.css';
import { Z, layerCssVariables } from '@/theme/layers';
import { AppBrandingEffects } from '@/components/branding/AppBranding';

// The whole theme comes from design/tokens.json (via tokens.generated.ts).
// Single light color scheme; no dark mode.
const theme = createTheme({
  primaryColor,
  primaryShade,
  // Bright Cyan (#09D0EF) is a light fill: buttons and badges on it get dark text, darker fills white.
  autoContrast: true,
  luminanceThreshold: 0.45,
  colors: mantineColors,
  white: color.bg.card,
  black: color.text.primary,
  fontFamily: fontFamily.body,
  fontFamilyMonospace: fontFamily.mono,
  headings: {
    fontFamily: fontFamily.heading,
    fontWeight: String(fontWeight.heading),
  },
  defaultRadius: 'md',
  radius,
  shadows,
  components: {
    Button: {
      defaultProps: {
        loaderProps: { type: 'oval' },
        size: 'md',
      },
    },
    Paper: {
      defaultProps: {
        radius: 'lg',
        shadow: 'sm',
      },
      styles: {
        root: {
          background: cssVar.bg.card,
          border: `1px solid ${cssVar.border.default}`,
        },
      },
    },
    Card: {
      defaultProps: {
        radius: 'lg',
        shadow: 'sm',
      },
      styles: {
        root: {
          background: cssVar.bg.card,
          border: `1px solid ${cssVar.border.default}`,
        },
      },
    },
    // Mantine's default Indicator z-index (200) ties modals/drawers, so avatar
    // dots in lists bled through overlays. 1 is enough to sit above the child.
    Indicator: {
      defaultProps: { zIndex: 1 },
    },
    // One stacking scale (theme/layers.ts): modals sit over every desktop layer (windows,
    // Launchpad, dock, menu-bar panels); menus / selects / popovers / date pickers / tooltips
    // (all built on Popover) sit over modals. Components never pass their own zIndex.
    ModalRoot: { defaultProps: { zIndex: Z.modal } },
    DrawerRoot: { defaultProps: { zIndex: Z.modal } },
    TooltipFloating: { defaultProps: { zIndex: Z.floating } },
    Modal: {
      defaultProps: { zIndex: Z.modal },
      styles: {
        content: {
          background: cssVar.bg.card,
          color: cssVar.text.primary,
          border: `1px solid ${cssVar.border.default}`,
        },
        header: {
          background: cssVar.bg.card,
          color: cssVar.text.primary,
        },
        title: {
          color: cssVar.text.primary,
        },
      },
    },
    Drawer: {
      defaultProps: { zIndex: Z.modal },
      styles: {
        content: {
          background: cssVar.bg.card,
          color: cssVar.text.primary,
        },
        header: {
          background: cssVar.bg.card,
          color: cssVar.text.primary,
        },
      },
    },
    Popover: {
      defaultProps: { zIndex: Z.floating },
      styles: {
        dropdown: {
          background: cssVar.bg.dropdown,
          border: `1px solid ${cssVar.border.default}`,
          color: cssVar.text.primary,
          boxShadow: shadows.lg,
        },
      },
    },
    Combobox: {
      styles: {
        dropdown: {
          background: cssVar.bg.dropdown,
          border: `1px solid ${cssVar.border.default}`,
          color: cssVar.text.primary,
          boxShadow: shadows.lg,
        },
        option: {
          borderRadius: radius.md,
        },
      },
    },
    Menu: {
      styles: {
        dropdown: {
          background: cssVar.bg.dropdown,
          border: `1px solid ${cssVar.border.default}`,
          color: cssVar.text.primary,
          boxShadow: shadows.lg,
        },
      },
    },
    Tooltip: {
      defaultProps: { zIndex: Z.floating },
      styles: {
        tooltip: {
          background: cssVar.bg.tooltip,
          color: cssVar.text.primary,
          border: `1px solid ${cssVar.border.default}`,
        },
      },
    },
    DateInput: {
      defaultProps: {
        inputMode: 'none',
      },
    },
    TimePicker: {
      defaultProps: TIME_PICKER_NO_KEYBOARD,
    },
  },
});

// Mantine's own surface/text variables, pointed at the semantic tokens.
const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: layerCssVariables(),
  light: {
    '--mantine-color-body': color.bg.page,
    '--mantine-color-text': color.text.primary,
    '--mantine-color-dimmed': color.text.secondary,
    '--mantine-color-placeholder': color.text.placeholder,
    '--mantine-color-default': color.bg.card,
    '--mantine-color-default-hover': color.bg.hover,
    '--mantine-color-default-border': color.border.strong,
    '--mantine-color-disabled': color.bg.disabled,
    '--mantine-color-disabled-color': color.text.disabled,
    '--mantine-color-disabled-border': color.border.strong,
  },
  dark: {},
});

export default function Providers({ children }: { children: React.ReactNode }) {
  // One client per browser tab, shared with the auth store (org switch, logout).
  const [queryClient] = useState(getQueryClient);

  // Events sent while the socket was down are lost: after a reconnect,
  // refetch whatever is on screen (pages rely on events, not polling).
  useEffect(
    () =>
      onSocketReconnect(() => {
        void queryClient.invalidateQueries({ refetchType: 'active' });
      }),
    [queryClient],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <MantineProvider
        theme={theme}
        cssVariablesResolver={cssVariablesResolver}
        forceColorScheme="light"
      >
        <DatesProvider settings={{ firstDayOfWeek: 1 }}>
          <Notifications zIndex={Z.toast} />
          <ConfirmHost />
          <AppBrandingEffects />
          {children}
        </DatesProvider>
      </MantineProvider>
    </QueryClientProvider>
  );
}

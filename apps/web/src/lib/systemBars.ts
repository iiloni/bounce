import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { useEffect } from 'react';
import { useMedia } from './media';

/** Status and navigation bar icons readable over the app's theme, which is the device's. */
export function useSystemBarsStyle() {
  const dark = useMedia('(prefers-color-scheme: dark)');
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    void SystemBars.setStyle({
      style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    }).catch(() => {});
  }, [dark]);
}

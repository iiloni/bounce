import { Gauge } from 'lucide-react';
import { AppIconPicker } from '@/components/AppIconPicker/AppIconPicker';
import { SettingsRow, SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { ThemePicker } from '@/components/ThemePicker/ThemePicker';
import { Switch } from '@/components/ui/switch';
import { haptics } from '@/lib/haptics';
import { useThemePreference } from '@/lib/theme';
import { setShowHomeFreshness, useUserSettings } from '@/lib/userSettings';

/**
 * How the app looks and what it shows: the theme and, on dev and preview builds, the app icon,
 * which are this device's, and what Pulse shows, which goes with the account to every device.
 */
export function AppearanceSettings() {
  const [theme, setTheme] = useThemePreference();
  const { showHomeFreshness } = useUserSettings();
  return (
    <div className="flex flex-col gap-6">
      <SettingsSection title="Theme" description="Only on this device.">
        <ThemePicker value={theme} onChange={setTheme} />
      </SettingsSection>
      <AppIconPicker />
      <SettingsSection title="Display" description="On every device you use Bounce on.">
        <SettingsRow icon={Gauge} label="Show Home Freshness %" description="At the top of Pulse">
          <Switch
            aria-label="Show Home Freshness %"
            checked={showHomeFreshness}
            onCheckedChange={(checked) => {
              haptics.toggle();
              setShowHomeFreshness(checked);
            }}
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

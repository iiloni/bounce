import { Gauge, Volume2 } from 'lucide-react';
import { AppIconPicker } from '@/components/AppIconPicker/AppIconPicker';
import { ClockPicker } from '@/components/ClockPicker/ClockPicker';
import { SettingsRow, SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { ThemePicker } from '@/components/ThemePicker/ThemePicker';
import { Switch } from '@/components/ui/switch';
import { useClockPreference } from '@/lib/clock';
import { haptics } from '@/lib/haptics';
import { playSound } from '@/lib/sound';
import { useThemePreference } from '@/lib/theme';
import { setShowHomeFreshness, setSound, useUserSettings } from '@/lib/userSettings';

/**
 * How the app looks, sounds and what it shows: the theme, the time format and, on dev and preview
 * builds, the app icon, which are this device's, and what Pulse shows and whether taps play a sound, which go
 * with the account to every device.
 */
export function AppearanceSettings() {
  const [theme, setTheme] = useThemePreference();
  const [clock, setClock] = useClockPreference();
  const { showHomeFreshness, sound } = useUserSettings();
  return (
    <div className="flex flex-col gap-6">
      <SettingsSection title="Theme" description="Only on this device.">
        <ThemePicker value={theme} onChange={setTheme} />
      </SettingsSection>
      <AppIconPicker />
      <SettingsSection title="Display and sound" description="On every device you use Bounce on.">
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
        <SettingsRow
          icon={Volume2}
          label="Sound"
          description="A short sound when you bounce or undo"
        >
          <Switch
            aria-label="Sound"
            checked={sound}
            onCheckedChange={(checked) => {
              haptics.toggle();
              setSound(checked);
              // Turning it on plays the sound it turns on, once.
              if (checked) playSound('bounce', true);
            }}
          />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        title="Time format"
        description="Only on this device. Automatic writes times as this device's language does."
      >
        <ClockPicker value={clock} onChange={setClock} />
      </SettingsSection>
    </div>
  );
}

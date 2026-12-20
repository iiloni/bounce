import { RELEASES_URL, REPOSITORY_URL, type ReleasesResponse } from '@bounce/shared';
import {
  CodeXml,
  Download,
  ExternalLink,
  type LucideIcon,
  RefreshCw,
  Server,
  Smartphone,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { SettingsRow, SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useSyncStatus } from '@/lib/syncStatus';
import {
  checkForUpdates,
  installServerVersion,
  useAndroidUpdateAvailable,
  useUpdates,
} from '@/lib/updates';
import { useUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { reloadForWebUpdate, useWebUpdates } from '@/lib/webUpdates';

const channelLabels = { stable: 'Stable', preview: 'Preview', dev: 'Development' };

/**
 * Settings › Update, Throw's: the server's release and the installed app's, the way to the
 * server's version (Android installs it, a browser reloads into it), and the channel's releases.
 */
export function AppUpdate() {
  const { incompatibility } = useSyncStatus();
  const { android, app, server, checking, error, installing, installError } = useUpdates();
  const available = useAndroidUpdateAvailable();
  const web = useWebUpdates();
  const reloadBlocked = useUpdateReloadBlocked();
  const channel = (android ? app?.channel : undefined) ?? server?.channel ?? 'dev';
  // Check for updates reads the channel's releases again too, as a new server version does.
  const [releasesCheck, setReleasesCheck] = useState(0);
  return (
    <>
      <div className="flex flex-col items-center gap-2 px-4 py-2 text-center">
        <BrandLockup orientation="stacked" iconSize={80} channel={channel} />
        <p className="text-muted-foreground text-sm">
          Self-hosted tracker for recurring chores that works offline.
        </p>
      </div>
      <SettingsSection title="Version">
        <SettingsRow
          icon={Server}
          label="Server version"
          description={server ? `${channelLabels[server.channel]} channel` : undefined}
        >
          <span className="text-sm">
            {server?.version ?? (server ? 'Development' : checking ? 'Checking…' : 'Unavailable')}
          </span>
        </SettingsRow>
        {android && (
          <SettingsRow
            icon={Smartphone}
            label="App version"
            description={app ? `${channelLabels[app.channel]} channel` : undefined}
          >
            <span className="text-sm">
              {app?.version ?? (checking ? 'Checking…' : 'Unavailable')}
            </span>
          </SettingsRow>
        )}
        <div className="flex flex-col gap-3 px-4 py-3">
          {incompatibility && (
            <p role="alert" className="text-destructive text-sm">
              {incompatibility === 'client-too-old'
                ? android
                  ? 'This app needs an update to sync with your server. Install the matching app version below or from GitHub releases.'
                  : 'This app needs an update to sync with your server. Reload to load the latest app; if this continues, close and reopen Bounce to apply its update.'
                : 'Your server needs an update to sync with this app. Ask your server administrator to update Bounce.'}{' '}
              Your trackers and queued changes stay on this device until sync resumes.
            </p>
          )}
          {android && server && app && (
            <p className="text-muted-foreground text-sm">
              {available
                ? `Bounce ${server.version} is available for this app.`
                : app.channel !== server.channel
                  ? 'This app and the server are on different release channels. Install the matching app from GitHub releases.'
                  : server.channel === 'dev'
                    ? 'Development builds do not receive release updates.'
                    : app.version === server.version
                      ? 'This app matches the server version.'
                      : 'No app update is available for this server.'}
            </p>
          )}
          {available && (
            <>
              <Button
                disabled={installing || checking}
                onClick={() => {
                  void installServerVersion();
                }}
              >
                <Download aria-hidden />
                {installing ? 'Preparing update…' : `Update to ${server?.version}`}
              </Button>
              <p className="text-muted-foreground text-xs">
                Android asks you to confirm the installation, and may ask you to allow Bounce to
                install updates. Your changes stay on this device.
              </p>
            </>
          )}
          {!android && (web.target || incompatibility === 'client-too-old') && (
            <>
              <Button
                disabled={web.reloading || reloadBlocked}
                onClick={() => {
                  void reloadForWebUpdate();
                }}
              >
                <RefreshCw aria-hidden />
                {web.reloading ? 'Preparing update…' : 'Reload to update'}
              </Button>
              <p className="text-muted-foreground text-xs">
                {reloadBlocked
                  ? 'Finish or close what you are editing before reloading.'
                  : 'Your changes stay on this device.'}
              </p>
            </>
          )}
          {[!android && web.error, error, installError].map(
            (message) =>
              message && (
                <p key={message} role="alert" className="text-destructive text-sm">
                  {message}
                </p>
              ),
          )}
          <Button
            variant="ghost"
            className="self-start"
            disabled={checking || installing}
            onClick={() => {
              setReleasesCheck((value) => value + 1);
              void checkForUpdates();
            }}
          >
            <RefreshCw aria-hidden />
            {checking ? 'Checking…' : 'Check for updates'}
          </Button>
        </div>
      </SettingsSection>
      <SettingsSection title="Project">
        <ProjectLink href={REPOSITORY_URL} label="GitHub repository" icon={CodeXml} />
        <ProjectLink href={RELEASES_URL} label="GitHub releases" icon={Download} />
      </SettingsSection>
      {server && server.channel !== 'dev' && (
        <ChannelReleases channel={server.channel} version={server.version} check={releasesCheck} />
      )}
    </>
  );
}

const linkClass =
  'rounded-2xl outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/70';

function ProjectLink({ href, label, icon }: { href: string; label: string; icon: LucideIcon }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      <SettingsRow icon={icon} label={label}>
        <ExternalLink className="size-4 text-muted-foreground" aria-hidden />
      </SettingsRow>
    </a>
  );
}

/** The server's channel's recent releases, which the server reads from GitHub for it. */
function ChannelReleases({
  channel,
  version,
  check,
}: {
  channel: ReleasesResponse['channel'];
  version: string | null;
  check: number;
}) {
  const [result, setResult] = useState<ReleasesResponse | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A retry, a check and a new server version must fetch again even when the channel has not changed.
  useEffect(() => {
    let active = true;
    setResult(null);
    setError(false);
    api
      .releases()
      .then((answer) => {
        if (!active) return;
        if (answer.channel === channel) setResult(answer);
        else setError(true);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [channel, version, check, attempt]);
  return (
    <SettingsSection
      title={`${channelLabels[channel]} releases`}
      description="Recent releases of your server’s channel. App updates follow the server’s version."
    >
      {error ? (
        <div className="flex items-center gap-3 px-4 py-3">
          <p role="alert" className="flex-1 text-muted-foreground text-sm">
            Could not load releases from GitHub.
          </p>
          <Button variant="ghost" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </Button>
        </div>
      ) : !result ? (
        <p className="px-4 py-3 text-muted-foreground text-sm">Loading releases…</p>
      ) : result.releases.length === 0 ? (
        <p className="px-4 py-3 text-muted-foreground text-sm">No releases in this channel yet.</p>
      ) : (
        result.releases.map((release) => (
          <a
            key={release.version}
            href={`${RELEASES_URL}/tag/v${release.version}`}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            <SettingsRow
              label={release.name}
              description={new Date(release.publishedAt).toLocaleDateString()}
            >
              <ExternalLink className="size-4 text-muted-foreground" aria-hidden />
            </SettingsRow>
          </a>
        ))
      )}
    </SettingsSection>
  );
}

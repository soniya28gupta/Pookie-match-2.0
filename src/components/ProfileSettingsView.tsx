import { useState } from 'react';
import { Award, Check, EyeOff, LogOut, Save, Shield, Trash2, Trophy } from 'lucide-react';
import { apiFetch, setStoredToken } from '../lib/api';
import { ThemeSwitcher } from './ThemeSwitcher';
import type { UserProfile } from '../types';

export function ProfileSettingsView({
  currentUser,
  onUserUpdated,
  onLoggedOut,
  onOpenAvatarStudio,
}: {
  currentUser: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onLoggedOut: () => void;
  onOpenAvatarStudio: () => void;
}) {
  const [name, setName] = useState(currentUser.name);
  const [bio, setBio] = useState(currentUser.bio);
  const [city, setCity] = useState(currentUser.city);
  const [interestsText, setInterestsText] = useState(currentUser.interests.join(', '));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const interests = interestsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name, bio, city, interests }),
      });
      onUserUpdated(res.user);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } finally {
      setSaving(false);
    }
  }

  async function toggleGhostMode() {
    if (currentUser.locationPrivacy.sharingEnabled && !currentUser.locationPrivacy.ghostMode) {
      const res = await apiFetch<{ locationPrivacy: UserProfile['locationPrivacy'] }>('/api/map/location/stop', {
        method: 'POST',
      });
      onUserUpdated({ ...currentUser, locationPrivacy: res.locationPrivacy });
    }
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setStoredToken(null);
    onLoggedOut();
  }

  async function handleDeleteAccount() {
    await apiFetch('/api/profile', { method: 'DELETE' });
    setStoredToken(null);
    onLoggedOut();
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:py-6 space-y-6">
      {/* Top Profile Summary */}
      <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <img
            src={currentUser.photos[0]}
            alt={currentUser.name}
            className="h-16 w-16 sm:h-20 sm:w-20 rounded-2xl object-cover border-2 border-pink-500"
          />
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold">
              {currentUser.name}, {currentUser.age}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--pm-text-muted)]">
              {currentUser.city} ·{' '}
              {currentUser.adultVerified && currentUser.verificationStatus === 'VERIFIED'
                ? 'Verified 18+'
                : `Status: ${currentUser.verificationStatus || 'NOT_STARTED'}`}{' '}
              · {currentUser.activityStatus.emoji} {currentUser.activityStatus.label}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs font-mono-num">
              <span className="inline-flex items-center gap-1 text-amber-500 font-semibold">
                <Trophy className="h-3.5 w-3.5" /> {currentUser.points} pts
              </span>
              <span className="inline-flex items-center gap-1 text-pink-500 font-semibold">
                <Award className="h-3.5 w-3.5" /> {currentUser.badges.length} badges
              </span>
              <span className="text-[var(--pm-text-muted)]">
                {currentUser.treasureInventory.length} treasures collected
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAvatarStudio}
          className="rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white cursor-pointer"
        >
          Customize 3D Avatar
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Edit Profile */}
        <form
          onSubmit={handleSave}
          className="lg:col-span-7 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-4"
        >
          <h3 className="font-display text-lg font-bold">Edit Profile</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1">Display Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2 text-sm outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2 text-sm outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1">Bio</label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2 text-sm outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1">
              Interests (comma separated)
            </label>
            <input
              type="text"
              value={interestsText}
              onChange={(e) => setInterestsText(e.target.value)}
              className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2 text-sm outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            {saved ? <Check className="h-4 w-4" /> : <Save className="h-4 w-4" />}
            <span>{saving ? 'Saving...' : saved ? 'Saved!' : 'Save Changes'}</span>
          </button>
        </form>

        {/* Global Theme, Privacy & Safety Settings */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 space-y-3">
            <h3 className="font-display text-lg font-bold">Appearance Mode</h3>
            <p className="text-xs text-[var(--pm-text-muted)]">
              Choose Bright, Dark, or System mode. Syncs across tabs and saves to your account.
            </p>
            <ThemeSwitcher />
          </div>

          <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-500" />
              <h3 className="font-display text-lg font-bold">Location &amp; Privacy</h3>
            </div>
            <p className="text-xs text-[var(--pm-text-muted)]">
              Status:{' '}
              <strong>
                {currentUser.locationPrivacy.sharingEnabled && !currentUser.locationPrivacy.ghostMode
                  ? 'Sharing live foreground location with mutual friends'
                  : 'Ghost Mode (Location OFF)'}
              </strong>
            </p>
            {currentUser.locationPrivacy.sharingEnabled && (
              <button
                type="button"
                onClick={toggleGhostMode}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <EyeOff className="h-4 w-4" />
                <span>Turn On Ghost Mode Now</span>
              </button>
            )}
          </div>

          <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 space-y-3">
            <h3 className="font-display text-lg font-bold">Treasure Inventory</h3>
            {currentUser.treasureInventory.length === 0 ? (
              <p className="text-xs text-[var(--pm-text-muted)]">
                Visit any cafe or park on the Social Map and open its 3D World to collect treasures!
              </p>
            ) : (
              <div className="max-h-36 overflow-y-auto space-y-1.5">
                {currentUser.treasureInventory.slice(0, 8).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between text-xs rounded-xl bg-[var(--pm-surface-muted)] px-3 py-2"
                  >
                    <span className="truncate font-medium">
                      {item.name} · {item.venueName}
                    </span>
                    <span className="font-mono-num text-pink-500 shrink-0">+{item.pointsAwarded}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] py-2.5 text-sm font-semibold cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span>Log Out</span>
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 text-rose-500 px-4 py-2.5 text-sm font-semibold cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleDeleteAccount}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-white px-4 py-2.5 text-sm font-semibold cursor-pointer"
              >
                <span>Confirm Delete</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

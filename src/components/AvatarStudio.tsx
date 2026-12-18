import { useRef, useState } from 'react';
import { Check, Download, Save, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Avatar3DCanvas } from './Avatar3D';
import type {
  ActivityStatus,
  AvatarAccessory,
  AvatarConfig,
  AvatarExpression,
  AvatarHairStyle,
  AvatarPose,
  UserProfile,
} from '../types';

const HAIR_STYLES: AvatarHairStyle[] = ['wavy', 'bob', 'spiky', 'bun', 'curly', 'buzz'];
const ACCESSORIES: AvatarAccessory[] = ['none', 'glasses', 'headphones', 'cap', 'crown', 'flower'];
const EXPRESSIONS: AvatarExpression[] = ['happy', 'wink', 'cool', 'excited', 'chill'];
const POSES: AvatarPose[] = ['idle', 'walk', 'sit', 'dance', 'sleep', 'celebrate'];
const SKIN_TONES = ['#f6d2b8', '#eab896', '#d99b72', '#c28056', '#8d5636'];
const OUTFIT_COLORS = ['#ec4899', '#8b5cf6', '#c084fc', '#fb7185', '#4d7c0f', '#0ea5e9'];
const HAIR_COLORS = ['#1c1426', '#3d251e', '#5a3222', '#a855f7', '#fbbf24'];

const ACTIVITIES: Array<{ type: ActivityStatus['type']; label: string; emoji: string }> = [
  { type: 'walking', label: 'Walking', emoji: '🚶' },
  { type: 'studying', label: 'Studying', emoji: '📚' },
  { type: 'gaming', label: 'Gaming', emoji: '🎮' },
  { type: 'music', label: 'Listening to music', emoji: '🎧' },
  { type: 'eating', label: 'Eating', emoji: '🍕' },
  { type: 'travelling', label: 'Travelling', emoji: '🚗' },
  { type: 'shopping', label: 'Shopping', emoji: '🛍️' },
  { type: 'relaxing', label: 'Relaxing', emoji: '🌴' },
  { type: 'sleeping', label: 'Sleeping', emoji: '😴' },
];

export function AvatarStudio({
  currentUser,
  onUserUpdated,
  onClose,
}: {
  currentUser: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onClose?: () => void;
}) {
  const [avatarConfig, setAvatarConfig] = useState<AvatarConfig>(currentUser.avatarConfig);
  const [activityType, setActivityType] = useState<ActivityStatus['type']>(currentUser.activityStatus.type);
  const [expiresInMinutes, setExpiresInMinutes] = useState<number>(120);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const exportFnRef = useRef<(() => void) | null>(null);

  async function saveChanges() {
    setSaving(true);
    setSavedNotice(false);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          avatarConfig,
          activityStatus: { type: activityType, expiresInMinutes },
        }),
      });
      onUserUpdated(res.user);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold">3D Avatar Studio</h2>
          <p className="text-xs sm:text-sm text-[var(--pm-text-muted)]">
            Customize your Three.js cartoon avatar, pose, and live map activity status
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportFnRef.current?.()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] px-3.5 py-2 text-xs font-semibold cursor-pointer"
          >
            <Download className="h-4 w-4 text-violet-500" />
            <span>Export .GLB</span>
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-[var(--pm-surface-muted)] px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              Back to Map
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 3D Preview */}
        <div className="lg:col-span-5 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-4 space-y-3">
          <Avatar3DCanvas
            config={avatarConfig}
            heightClass="h-80 sm:h-96"
            onExportReady={(fn) => {
              exportFnRef.current = fn;
            }}
          />
          <div className="text-center text-xs text-[var(--pm-text-muted)]">
            Drag to rotate · Scroll or pinch to zoom
          </div>
        </div>

        {/* Customization Controls */}
        <div className="lg:col-span-7 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-5">
          {/* Skin & Hair Color */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--pm-text-muted)] mb-2">Skin Tone</label>
              <div className="flex flex-wrap gap-2">
                {SKIN_TONES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarConfig((a) => ({ ...a, skinTone: c }))}
                    className={`h-8 w-8 rounded-full border-2 cursor-pointer ${
                      avatarConfig.skinTone === c ? 'border-pink-500 scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--pm-text-muted)] mb-2">Hair Color</label>
              <div className="flex flex-wrap gap-2">
                {HAIR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarConfig((a) => ({ ...a, hairColor: c }))}
                    className={`h-8 w-8 rounded-full border-2 cursor-pointer ${
                      avatarConfig.hairColor === c ? 'border-pink-500 scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Hair Style */}
          <div>
            <label className="block text-xs font-semibold text-[var(--pm-text-muted)] mb-2">Hairstyle</label>
            <div className="flex flex-wrap gap-2">
              {HAIR_STYLES.map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => setAvatarConfig((a) => ({ ...a, hairStyle: style }))}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold capitalize border cursor-pointer ${
                    avatarConfig.hairStyle === style
                      ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                      : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                  }`}
                >
                  {style}
                </button>
              ))}
            </div>
          </div>

          {/* Outfit Color */}
          <div>
            <label className="block text-xs font-semibold text-[var(--pm-text-muted)] mb-2">Outfit Color</label>
            <div className="flex flex-wrap gap-2">
              {OUTFIT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAvatarConfig((a) => ({ ...a, outfitColor: c }))}
                  className={`h-8 w-8 rounded-full border-2 cursor-pointer ${
                    avatarConfig.outfitColor === c ? 'border-pink-500 scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          {/* Accessories & Expression */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--pm-text-muted)] mb-2">Accessory</label>
              <div className="flex flex-wrap gap-1.5">
                {ACCESSORIES.map((acc) => (
                  <button
                    key={acc}
                    type="button"
                    onClick={() => setAvatarConfig((a) => ({ ...a, accessory: acc }))}
                    className={`rounded-xl px-2.5 py-1.5 text-xs font-medium capitalize border cursor-pointer ${
                      avatarConfig.accessory === acc
                        ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                        : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                    }`}
                  >
                    {acc}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--pm-text-muted)] mb-2">Expression &amp; Pose</label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {EXPRESSIONS.map((exp) => (
                  <button
                    key={exp}
                    type="button"
                    onClick={() => setAvatarConfig((a) => ({ ...a, expression: exp }))}
                    className={`rounded-xl px-2.5 py-1.5 text-xs font-medium capitalize border cursor-pointer ${
                      avatarConfig.expression === exp
                        ? 'border-violet-500 bg-violet-500/15 text-violet-600 dark:text-violet-300'
                        : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                    }`}
                  >
                    {exp}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {POSES.map((pose) => (
                  <button
                    key={pose}
                    type="button"
                    onClick={() => setAvatarConfig((a) => ({ ...a, pose }))}
                    className={`rounded-xl px-2.5 py-1.5 text-xs font-medium capitalize border cursor-pointer ${
                      avatarConfig.pose === pose
                        ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                        : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                    }`}
                  >
                    {pose}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Map Activity Status */}
          <div className="rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-pink-500" />
                <span>Your Map Activity Status (User-Selected)</span>
              </div>
              <select
                value={expiresInMinutes}
                onChange={(e) => setExpiresInMinutes(Number(e.target.value))}
                className="rounded-lg border border-[var(--pm-border)] bg-[var(--pm-surface)] px-2.5 py-1 text-xs"
              >
                <option value={30}>Expires in 30m</option>
                <option value={120}>Expires in 2h</option>
                <option value={0}>No expiry</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              {ACTIVITIES.map((act) => (
                <button
                  key={act.type}
                  type="button"
                  onClick={() => setActivityType(act.type)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium border cursor-pointer ${
                    activityType === act.type
                      ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                      : 'border-[var(--pm-border)] bg-[var(--pm-surface)]'
                  }`}
                >
                  <span>{act.emoji}</span>
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={saveChanges}
            className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-6 py-3 text-sm font-semibold text-white flex items-center justify-center gap-2 cursor-pointer"
          >
            {savedNotice ? <Check className="h-4 w-4" /> : <Save className="h-4 w-4" />}
            <span>{saving ? 'Saving...' : savedNotice ? 'Avatar & Activity Saved!' : 'Save Avatar to Profile'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

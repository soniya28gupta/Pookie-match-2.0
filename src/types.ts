export type ThemeMode = 'bright' | 'dark' | 'system';

export type ActivityType =
  | 'walking'
  | 'studying'
  | 'gaming'
  | 'music'
  | 'eating'
  | 'travelling'
  | 'shopping'
  | 'relaxing'
  | 'sleeping';

export type AvatarHairStyle = 'wavy' | 'bob' | 'spiky' | 'bun' | 'curly' | 'buzz';
export type AvatarOutfit = 'hoodie' | 'jacket' | 'cardigan' | 'tee' | 'blazer';
export type AvatarAccessory = 'none' | 'glasses' | 'headphones' | 'cap' | 'crown' | 'flower';
export type AvatarExpression = 'happy' | 'wink' | 'cool' | 'excited' | 'chill';
export type AvatarPose = 'idle' | 'walk' | 'sit' | 'dance' | 'sleep' | 'celebrate';

export interface AvatarConfig {
  skinTone: string;
  hairStyle: AvatarHairStyle;
  hairColor: string;
  outfit: AvatarOutfit;
  outfitColor: string;
  accessory: AvatarAccessory;
  expression: AvatarExpression;
  pose: AvatarPose;
}

export interface ActivityStatus {
  type: ActivityType;
  label: string;
  emoji: string;
  updatedAt: number;
  expiresAt?: number | null;
}

export interface LocationPrivacy {
  sharingEnabled: boolean; // Always false by default
  ghostMode: boolean; // Always true by default
  shareMode: 'all_friends' | 'selected_friends';
  allowedFriendIds: string[];
  excludedFriendIds: string[];
  lastLat?: number | null;
  lastLng?: number | null;
  lastUpdatedAt?: number | null;
  expiresAt?: number | null;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  age: number;
  adultVerified: boolean;
  bio: string;
  interests: string[];
  photos: string[];
  city: string;
  verificationStatus: 'verified' | 'demo';
  isDemo?: boolean;
  points: number;
  badges: string[];
  treasureInventory: TreasureInventoryItem[];
  themePreference: ThemeMode;
  avatarConfig: AvatarConfig;
  activityStatus: ActivityStatus;
  locationPrivacy: LocationPrivacy;
  blockedUserIds: string[];
  notificationPrefs: {
    matches: boolean;
    messages: boolean;
    syncChallenges: boolean;
    mapTreasures: boolean;
  };
  online?: boolean;
  lastSeenAt?: number;
  createdAt: number;
}

export interface TreasureInventoryItem {
  id: string;
  catalogId: string;
  name: string;
  venueName: string;
  pointsAwarded: number;
  collectedAt: number;
}

export interface DiscoverProfile {
  id: string;
  name: string;
  age: number;
  bio: string;
  interests: string[];
  photos: string[];
  city: string;
  distanceKm: number;
  verificationStatus: 'verified' | 'demo';
  isDemo: boolean;
  demoLabel?: string;
  compatibilityHint: number;
  compatibilityTraits: string[];
  avatarConfig: AvatarConfig;
  online?: boolean;
}

export type SwipeAction = 'like' | 'superlike' | 'pass';

export interface SwipeRecord {
  id: string;
  fromUserId: string;
  toUserId: string;
  action: SwipeAction;
  createdAt: number;
}

export interface MatchRecord {
  id: string;
  userIds: [string, string];
  via: 'swipe' | 'sync';
  compatibilityScore?: number;
  createdAt: number;
  lastMessageAt?: number;
  otherUser?: PublicProfileSummary;
}

export interface PublicProfileSummary {
  id: string;
  name: string;
  age: number;
  bio: string;
  interests: string[];
  photos: string[];
  city: string;
  verificationStatus: 'verified' | 'demo';
  isDemo: boolean;
  avatarConfig: AvatarConfig;
  activityStatus: ActivityStatus;
  online: boolean;
  lastSeenAt: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  senderId: string;
  text: string;
  imageDataUrl?: string;
  voiceDataUrl?: string;
  voiceDurationSec?: number;
  createdAt: number;
  deliveredTo: string[];
  readBy: string[];
}

export interface SyncQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
  category: string;
}

export interface SyncSession {
  id: string;
  challengerId: string;
  targetId: string;
  challengerName: string;
  targetName: string;
  status: 'pending' | 'accepted' | 'declined' | 'active' | 'completed' | 'abandoned';
  questions: SyncQuestion[];
  currentQuestionIndex: number;
  thresholdPercent: number;
  answers: Record<string, Record<string, number>>; // questionId -> { userId: optionIndex }
  compatibilityPercent?: number;
  sharedCount?: number;
  matched?: boolean;
  matchId?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}

export type VenueCategory = 'cafe' | 'restaurant' | 'park' | 'mall' | 'attraction';

export interface SocialMapVenue {
  id: string;
  name: string;
  category: VenueCategory;
  lat: number;
  lng: number;
  address: string;
  distanceKm?: number;
  source: 'osm' | 'directory';
}

export type CollectibleKind = '3d' | 'sticker';

export interface MapObjectCatalogItem {
  id: string;
  name: string;
  kind: CollectibleKind;
  emoji: string;
  modelType: 'chest' | 'key' | 'heart_gem' | 'star' | 'gift' | 'mascot' | 'sticker';
  color: string;
  points: number;
  requiresKey?: boolean;
  description: string;
}

export interface VenueObject3D {
  id: string;
  venueId: string;
  catalogId: string;
  name: string;
  kind: CollectibleKind;
  modelType: 'chest' | 'key' | 'heart_gem' | 'star' | 'gift' | 'mascot' | 'sticker';
  emoji: string;
  color: string;
  points: number;
  requiresKey: boolean;
  customLabel?: string;
  customImageUrl?: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  ownerId: string;
  ownerName: string;
  collectedBy?: string | null;
  collectedAt?: number | null;
  version: number;
  createdAt: number;
}

export interface FriendMapPresence {
  userId: string;
  name: string;
  age: number;
  photo: string;
  avatarConfig: AvatarConfig;
  activityStatus: ActivityStatus;
  online: boolean;
  lastSeenAt: number;
  locationShared: boolean;
  lat?: number;
  lng?: number;
  locationUpdatedAt?: number;
}

export type ArcadeGameId =
  | 'glass_slipper'
  | 'compat_sync'
  | 'sketch_mode'
  | 'escape_room'
  | 'truth_dare';

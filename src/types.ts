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

export type AvatarFaceShape = 'oval' | 'round' | 'heart' | 'square';
export type AvatarEyeStyle = 'bright' | 'hazel' | 'cat' | 'dreamy';
export type AvatarBrowStyle = 'soft' | 'arched' | 'bold' | 'relaxed';
export type AvatarNoseStyle = 'button' | 'classic' | 'petite';
export type AvatarMouthStyle = 'smile' | 'grin' | 'smirk' | 'chill';
export type AvatarBottomStyle = 'jeans' | 'joggers' | 'shorts' | 'skirt';
export type AvatarShoeStyle = 'sneakers' | 'boots' | 'loafers';

export interface AvatarConfig {
  skinTone: string;
  faceShape?: AvatarFaceShape;
  hairStyle: AvatarHairStyle;
  hairColor: string;
  eyes?: AvatarEyeStyle;
  eyebrows?: AvatarBrowStyle;
  nose?: AvatarNoseStyle;
  mouth?: AvatarMouthStyle;
  outfit: AvatarOutfit;
  outfitColor: string;
  bottom?: AvatarBottomStyle;
  bottomColor?: string;
  shoes?: AvatarShoeStyle;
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
  footstepsEnabled?: boolean;
  shareMode: 'all_friends' | 'selected_friends';
  allowedFriendIds: string[];
  excludedFriendIds: string[];
  lastLat?: number | null;
  lastLng?: number | null;
  lastUpdatedAt?: number | null;
  expiresAt?: number | null;
}

export type AuthProviderId = 'email' | 'google' | 'phone';

export type AgeVerificationStatus =
  | 'NOT_STARTED'
  | 'PENDING'
  | 'VERIFIED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'REVIEW_REQUIRED';

export type AgeVerificationProviderId = 'persona' | 'veriff' | 'sumsub';

export interface AgeVerificationWebhookEvent {
  id: string;
  eventKey: string;
  provider: AgeVerificationProviderId;
  referenceId: string;
  userId?: string;
  status: AgeVerificationStatus;
  processedAt: number;
}

export interface UserProfile {
  id: string;
  email: string;
  phone?: string;
  googleSub?: string;
  authProviders?: AuthProviderId[];
  name: string;
  age: number;
  adultVerified: boolean;
  bio: string;
  interests: string[];
  photos: string[];
  city: string;
  verificationStatus: AgeVerificationStatus;
  ageVerificationProvider?: AgeVerificationProviderId | null;
  providerVerificationReference?: string | null;
  providerVerificationUrl?: string | null;
  verifiedAt?: number | null;
  verificationExpiresAt?: number | null;
  verificationUpdatedAt?: number | null;
  verificationRejectionReason?: string | null;
  legacyUnverifiedMigratedAt?: number | null;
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
  verificationStatus: AgeVerificationStatus | 'demo';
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
  verificationStatus: AgeVerificationStatus | 'demo';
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

export type MapVisibility = 'all' | 'us_two' | 'matches' | 'mine';
export type MapReactionType = 'love' | 'warm' | 'keep';
export type MapMemoryKind = '3d_gift' | 'note' | 'photo' | 'voice' | 'video';

export interface MapReplyRecord {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: number;
}

export interface MapReactionsMap {
  love: string[];
  warm: string[];
  keep: string[];
}

export interface MapMemoryRecord {
  id: string;
  kind: MapMemoryKind;
  giftKind?: 'teddy' | 'flowers' | 'cat' | 'lamp';
  title: string;
  text: string;
  mediaDataUrl?: string;
  lat: number;
  lng: number;
  venueId?: string;
  venueName?: string;
  ownerId: string;
  ownerName: string;
  ownerPhoto: string;
  visibility: MapVisibility;
  targetUserId?: string;
  reactions: MapReactionsMap;
  replies: MapReplyRecord[];
  createdAt: number;
  expiresAt?: number | null;
}

export interface MapDropRecord {
  id: string;
  catalogId: string;
  itemName: string;
  emoji: string;
  isVip: boolean;
  note: string;
  mediaDataUrl?: string;
  lat: number;
  lng: number;
  venueId?: string;
  venueName?: string;
  ownerId: string;
  ownerName: string;
  ownerPhoto: string;
  visibility: MapVisibility;
  targetUserId?: string;
  reactions: MapReactionsMap;
  replies: MapReplyRecord[];
  collectedBy?: string | null;
  createdAt: number;
  expiresAt?: number | null;
}

export interface MapFootstepRecord {
  id: string;
  userId: string;
  lat: number;
  lng: number;
  city?: string;
  createdAt: number;
}

export interface MapVisitRecord {
  id: string;
  userId: string;
  venueId: string;
  venueName: string;
  category?: string;
  lat: number;
  lng: number;
  visitCount: number;
  lastVisitedAt: number;
}

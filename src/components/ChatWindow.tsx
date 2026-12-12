import { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo, memo, lazy, Suspense } from 'react';
import { isOfficialChatId } from '../lib/sweetId/official';
import { BadgeCheck } from 'lucide-react';
import { Send, Phone, Video, FileText, X, Mic, AlertCircle, Check, ArrowLeft, Pencil, Reply, Lock, Bookmark, Save, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { Message, type Reaction, type MessageReactionState } from './Message';
import { ChatMenu } from './ChatMenu';
import { useChatTheme } from '../theme/useChatTheme';
import { useTheme } from '../theme/ThemeProvider';
import { applyPageChrome, tokensToVars } from '../theme/apply';
import { isDarkColor } from '../theme/color';
import { PanelThemeScope } from '../theme/panelTheme';
import { chatShowsHearts, useAppIsSweet } from '../theme/sweetHearts';
import { useIsMobile } from '../hooks/useIsMobile';
import { FloatingHearts } from './FloatingHearts';
import { ChatThemeSheet } from './theme/ChatThemeSheet';
import { ThemeChangeNote } from './theme/ThemeChangeNote';
import { E2eInfoSheet } from './E2eInfoSheet';
import { CandyCheckSheet, KeyChangeAcceptSheet, KeyChangeBar, KeyChangeExplainSheet } from './ChatSecurity';
import { acceptNewKeys, cachedContactSecurity, confirmCandyMatch, contactSecurity, type ContactSecurity } from '../lib/e2e/contactSecurity';
import { UserProfileView } from './UserProfileView';
import { SweetKeyboard } from './SweetKeyboard';
import { learnFromMessage } from '../predictionService';
import { localDB } from '../db';
import { CallOverlay } from './CallOverlay';
import { ImageViewerModal } from './ImageViewerModal';
import { OfflineBadge } from './OfflineBadge';
import { usePresence } from '../hooks/usePresence';
import { compressImage } from '../lib/imageCompression';
import { formatGeo, type GeoPoint } from '../lib/map/geo';
import { directChatId, ensureDirectChat } from '../lib/directChat';
import { saveMediaBlob } from '../lib/mediaCache';
import { LOCKED_MEDIA_MAX_REAL_BYTES, lockAndUpload, makeMediaRef, newFileIds, readPhotoInfo, readVideoInfo, yieldEveryFor, MediaTooBigError, type VideoInfo } from '../lib/e2e/mediaFiles';
import { lockedSrc, registerMediaRef } from '../lib/e2e/lockedSrc';
import type { MediaRef } from '../lib/e2e/codec';
import { usePerformance } from '../contexts/PerformanceContext';

// Leaflet (map library + its CSS) only loads the first time someone opens
// the location picker, instead of with every chat.
const LocationPicker = lazy(() => import('./LocationPicker'));
const LocationViewer = lazy(() => import('./map/LocationViewer'));
import { useBackableState } from '../hooks/useBackableState';
import { queuePendingMessage, retryPendingMessage, subscribeToSyncEvents } from '../hooks/useOfflineSync';
import { cachedChatE2eState, chatE2eState, decryptMessage, decryptMessages, messageFields, warmUpSending, writeWithFreshKey, UNACTIVATED_MAX_CHARS, type ChatE2eState } from '../lib/e2e/messages';
import { E2eError } from '../lib/e2e/keyring';
import { loadChatReactions, openReactionRow, queuedReactions } from '../lib/e2e/reactions';
import { applyReaction, summarise, type ReactionMap } from '../lib/e2e/reactionCodec';
import { cachedOthersRead, canHaveReceipts, flushReceiptNow, loadOthersReceipts, localMarker, markRead, openReceiptRow, saveOthersRead, type ReceiptRow } from '../lib/e2e/receipts';
import { furthest, readIds, type ReadMarker } from '../lib/e2e/receiptCodec';
import { useNotify } from '../contexts/NotificationContext';
import { useCall } from '../hooks/useCall';
import { loadHiddenMessageIds, hideMessageLocally } from '../lib/hiddenMessages';
import { requestChatListRefresh } from '../hooks/chatListRefresh';
import { onMessageStored } from '../hooks/messageBus';
import { formatMessagePreview } from '../lib/messagePreview';
import { consumeChatAccess, getCachedVault, peekVault } from '../lib/vault';
import { VaultGate } from './VaultGate';
import { ensureSelfChat, isSelfChatId, selfChatId, SELF_CHAT_NAME } from '../lib/selfChat';

interface ChatWindowProps {
  chatId: string;
  theme: 'light' | 'dark' | 'sweet';
  onBack?: () => void;
}

const NO_MEDIA_TEXT = 'Activate your account to send photos, files, voice, video or places. Until then you can send text only.';

interface MessageType {
  id: string;
  chat_id: string;
  sender_id: string;
  content: string | null;
  type: string;
  media_url: string | null;
  media_ref?: MediaRef | null;
  reply_to_id: string | null;
  is_edited: boolean;
  is_deleted: boolean;
  created_at: string;
  delivery_status?: 'sending' | 'sent' | 'pending' | 'failed';
  profiles: {
    display_name: string;
    avatar_url: string | null;
    username: string;
  };
}

interface ChatInfo {
  id: string;
  type: 'direct' | 'group';
  name: string | null;
  last_message_content?: string | null;
  last_message_time?: string | null;
  otherUser?: {
    id: string;
    display_name: string;
    avatar_url: string | null;
    last_seen: string;
  };
}

// Stable empty sentinels — referentially stable across renders
const REACTIONS_EMOJIS = ['💖', '🥰', '😍', '💋', '😂'] as const;
const EMPTY_REACTIONS: Reaction[] = [];
const EMPTY_USER_MAP: Record<string, string> = {};

const TEXTAREA_MAX_HEIGHT = 150;

function formatLastSeen(lastSeenTimestamp: string | null | undefined): string {
  if (!lastSeenTimestamp) return 'last seen long time ago';
  const date = new Date(lastSeenTimestamp);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const diffInSeconds = Math.abs(now.getTime() - date.getTime()) / 1000;
  if (diffInSeconds <= 300) return 'last seen just now';
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(hours / 24);
  if (hours < 1) return `last seen ${Math.floor(diff / (1000 * 60))}m ago`;
  if (hours < 24) return `last seen ${hours}h ago`;
  if (days <= 7) return `last seen ${days}d ago`;
  if (days > 7 && days <= 30) return 'last seen within a month';
  return 'last seen long time ago';
}

// Updates only itself on a timer so "last seen 5m ago" stays current —
// previously a 10s timer re-rendered the whole chat window for this.
function LastSeenText({ lastSeen }: { lastSeen: string | null | undefined }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(timer);
  }, []);
  return <>{formatLastSeen(lastSeen)}</>;
}

interface MessageListProps {
  messages: MessageType[];
  replyParents: Record<string, MessageType>;
  messageReactions: Record<string, MessageReactionState>;
  highlightedMessageId: string | null;
  unreadDividerId: string | null;
  /** The other person's "read up to here" marker (3d): two ticks up to it. */
  othersRead: ReadMarker | null;
  userId: string | undefined;
  chatId: string;
  /** The chat currently has a shared "Both of us" theme. */
  hasSharedTheme: boolean;
  theme: 'light' | 'dark' | 'sweet';
  onDelete: (messageId: string) => void;
  onHide: (messageId: string) => void;
  onEdit: (messageId: string, content: string) => void;
  onReply: (message: MessageType) => void;
  onJumpToReplied: (messageId: string) => void;
  onViewMedia: (messageId: string) => void;
  onViewLocation: (point: GeoPoint, senderName: string | null) => void;
  onRetry: (messageId: string) => void;
}

// Memoized so ChatWindow re-renders that don't touch the list — every
// keystroke in the input, header updates — skip looping over every message.
// All the handlers passed in are stable useCallbacks, so in practice this
// only re-renders when the messages, reactions or highlight change.
const MessageList = memo(function MessageList({
  messages, replyParents, messageReactions, highlightedMessageId, unreadDividerId, othersRead, userId, chatId, hasSharedTheme, theme,
  onDelete, onHide, onEdit, onReply, onJumpToReplied, onViewMedia, onViewLocation, onRetry,
}: MessageListProps) {
  // Reply parents are looked up once per message below — a Map keeps that
  // O(1) instead of scanning every loaded message for each reply.
  const messagesById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  // Only the newest theme note can offer "Use it" — older ones describe
  // themes that have since been replaced.
  const latestThemeNoteId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].type === 'theme_change') return messages[i].id;
    return null;
  }, [messages]);
  // Which of my messages the other person has read: worked out here, from
  // their locked marker (the server doesn't know).
  const readSet = useMemo(() => readIds(messages, othersRead), [messages, othersRead]);

  return (
    <>
      {messages.map((message, index) => {
        const showAvatar = index === 0 || messages[index - 1].sender_id !== message.sender_id;
        const msgDate = new Date(message.created_at).toDateString();
        const prevMsgDate = index > 0 ? new Date(messages[index - 1].created_at).toDateString() : null;
        const showDateSeparator = msgDate !== prevMsgDate;
        const isOwn = message.sender_id === userId;
        const isSending = message.delivery_status === 'sending';
        const isPending = message.delivery_status === 'pending';
        const isFailed = message.delivery_status === 'failed';
        const reactionState = messageReactions[message.id];
        // The message this one replies to — from the loaded window, or the
        // on-demand-fetched parents map when it's older than the window.
        const repliedTo = message.reply_to_id
          ? (messagesById.get(message.reply_to_id) || replyParents[message.reply_to_id])
          : undefined;

        // "X changed the chat theme to …" — a centred note, not a bubble.
        if (message.type === 'theme_change') {
          return (
            <div key={message.id} id={`msg-${message.id}`}>
              <ThemeChangeNote
                chatId={chatId}
                label={message.content ?? ''}
                isOwn={isOwn}
                senderName={message.profiles?.display_name || 'They'}
                canAdopt={hasSharedTheme && message.id === latestThemeNoteId}
              />
            </div>
          );
        }

        return (
          <div
            key={message.id}
            id={`msg-${message.id}`}
            className={`group rounded-2xl transition-colors duration-500 ${
              highlightedMessageId === message.id ? 'bg-th-primary/20' : ''
            }`}
          >
            <Message
              message={message}
              isOwn={isOwn}
              showAvatar={showAvatar}
              showDateSeparator={showDateSeparator}
              reactions={REACTIONS_EMOJIS as unknown as string[]}
              theme={theme}
              onDelete={onDelete}
              onHide={onHide}
              onEdit={onEdit}
              onReply={(m) => onReply(m as MessageType)}
              repliedTo={repliedTo}
              onJumpToReplied={onJumpToReplied}
              showUnreadDivider={message.id === unreadDividerId}
              currentUserId={userId}
              onViewMedia={onViewMedia}
              onViewLocation={onViewLocation}
              initialDbReactions={reactionState?.reactions ?? EMPTY_REACTIONS}
              initialUserMap={reactionState?.userMap ?? EMPTY_USER_MAP}
            />

            {isOwn && (
              <div className="flex flex-col items-end gap-1 mt-1 px-4">
                {isSending && (
                  <div className="flex items-center gap-1 text-[10px] text-th-ink-soft">
                    <div className={`w-2.5 h-2.5 border-2 border-t-transparent rounded-full animate-spin border-th-primary`} />
                    <span>Sending...</span>
                  </div>
                )}
                {isPending && (
                  // Sent while offline: kept on this phone, goes out by itself
                  // when the connection returns (owner, 3d: a save icon, not a tick).
                  <div
                    className="flex items-center gap-1 text-[10px] text-th-ink-soft"
                    title="Saved on this phone. It will be sent when you’re back online."
                    aria-label="Saved on this phone. It will be sent when you’re back online."
                  >
                    <Save className="w-3 h-3 opacity-70" />
                    <span>Saved</span>
                  </div>
                )}
                {isFailed && (
                  <button
                    onClick={() => onRetry(message.id)}
                    className="flex items-center gap-1 text-[10px] text-th-danger font-bold"
                  >
                    <AlertCircle className="w-3 h-3" />
                    <span>Failed - Tap to retry</span>
                  </button>
                )}
                {!isSending && !isPending && !isFailed && (
                  <div className={`flex items-center gap-1 text-xs transition-colors ${
                    'text-th-ink-soft'
                  }`}>
                    {readSet.has(message.id) ? (
                      <div className="flex items-center" aria-label="Read">
                        <Check className={`w-3 h-3 text-th-link`} />
                        <Check className={`w-3 h-3 -ml-1.5 text-th-link`} />
                      </div>
                    ) : (
                      <Check className="w-3 h-3 opacity-60" aria-label="Sent" />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
});

// `theme` (the app's) is no longer read here: inside the chat everything
// follows the chat's own theme — see useChatTheme below.
export function ChatWindow({ chatId, onBack }: ChatWindowProps) {
  const { user } = useAuth();
  const { isOnline: isUserOnline } = usePresence(user?.id);
  const { showError, showSuccess } = useNotify();
  const { perfLevel } = usePerformance();
  const perfRef = useRef(perfLevel);
  perfRef.current = perfLevel;
  // Unactivated accounts send text only (owner Q4-5 / Q4B-2); read by handlers that must not be re-created.
  const unactivatedRef = useRef(false);
  const [messages, setMessages] = useState<MessageType[]>([]);
  // Mirror of `messages` for async loops (jump-to-message) that can't rely on
  // the render-time closure's value.
  const messagesRef = useRef<MessageType[]>([]);
  messagesRef.current = messages;
  const [chatInfo, setChatInfo] = useState<ChatInfo | null>(null);

  // ── Older-message pagination (scroll up to load the previous page) ──────────
  const MESSAGE_PAGE_SIZE = 60;
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const hasMoreOlderRef = useRef(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadingOlderRef = useRef(false);
  // Set right before a prepend so the scroll effect anchors the viewport
  // instead of jumping to the bottom.
  const justPrependedRef = useRef(false);
  const prevScrollHeightRef = useRef(0);

  // Parent messages referenced by a reply whose parent is OUTSIDE the loaded
  // window (older than the current page) — fetched on demand so the quote
  // still renders.
  const [replyParents, setReplyParents] = useState<Record<string, MessageType>>({});
  // Briefly highlighted after a jump-to-message so the user sees where they landed.
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);

  // The first unread (received, not-yet-read) message when the chat was opened —
  // an "Unread messages" divider is drawn just above it, and the chat opens
  // scrolled there. Snapshotted on open so it stays put even after we mark
  // everything read. null = no unread, open at the bottom.
  const [unreadDividerId, setUnreadDividerId] = useState<string | null>(null);
  // The other person's locked "read up to here" marker (3d), unlocked here.
  const [othersRead, setOthersRead] = useState<{ chatId: string; marker: ReadMarker } | null>(null);
  // What the ticks use: the live/loaded marker, or the one saved on this
  // phone until that arrives (so a chat never flashes "one tick" on open).
  const othersReadShown = useMemo(() => {
    const id = chatInfo?.id;
    if (!id || !user?.id) return null;
    const saved = cachedOthersRead(user.id, id);
    return furthest(saved, othersRead && othersRead.chatId === id ? othersRead.marker : null);
  }, [chatInfo?.id, user?.id, othersRead]);
  // Whether we've done the one-time instant positioning for this chat (so the
  // scroll effect doesn't fight it), and the last message id we've seen at the
  // bottom (to detect genuinely-new appended messages).
  const didInitialScrollRef = useRef(false);
  const prevLastIdRef = useRef<string | null>(null);
  // Set once the authoritative load has committed, so the initial-position
  // layout effect doesn't fire off the (possibly-stale) cache render.
  const initialReadyRef = useRef(false);
  // Whether the view should keep pinning to the bottom. True on open and while
  // the user is at/near the bottom; turned off once they scroll up. This is
  // what keeps us at the newest message even as avatars/images load in and
  // grow the content after the first paint.
  const stickToBottomRef = useRef(true);
  // When a chat opens WITH unread messages, we anchor the "Unread messages"
  // divider near the middle of the screen (instead of the bottom) during the
  // brief settle window while content/images load. Holds that message id; null
  // otherwise.
  const openUnreadAnchorRef = useRef<string | null>(null);
  // True while WE are programmatically scrolling, so the scroll handler ignores
  // those events (doesn't mistake them for the user scrolling and cancel the
  // anchor / trigger load-older).
  const isAutoScrollingRef = useRef(false);
  const autoScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [newMessage, setNewMessage] = useState('');
  // When set, the composer is editing an existing message instead of sending
  // a new one. Holds the message id being edited.
  const [editingMessage, setEditingMessage] = useState<{ id: string } | null>(null);
  // When set, the next sent message is a reply to this one (its reply_to_id).
  const [replyingTo, setReplyingTo] = useState<MessageType | null>(null);
  // Encryption status of this chat (owner's rules for unactivated accounts):
  // 'waiting' = the other person hasn't activated, so nothing can be sent yet;
  // 'me_unactivated' = my messages go unencrypted, 50 characters max, no calls.
  const [e2eState, setE2eState] = useState<ChatE2eState | null>(null);
  unactivatedRef.current = e2eState?.kind === 'me_unactivated';
  // The "end-to-end encrypted" explanation sheet (3e-a).
  const [showE2eInfo, setShowE2eInfo] = useState(false);
  useBackableState(showE2eInfo, () => setShowE2eInfo(false));
  // Full-screen location (Phase 4 A1).
  const [viewLocation, setViewLocation] = useState<{ point: GeoPoint; title: string } | null>(null);
  useBackableState(viewLocation !== null, () => setViewLocation(null));
  const handleViewLocation = useCallback((point: GeoPoint, senderName: string | null) => {
    setViewLocation({ point, title: senderName ? `${senderName}’s spot` : 'Your spot' });
  }, []);
  // Candy Check + key-change warning (3e-b): the other person's key state,
  // and which sheet is open.
  const [security, setSecurity] = useState<ContactSecurity | null>(null);
  const [securitySheet, setSecuritySheet] = useState<null | 'candy' | 'explain' | 'accept'>(null);
  useBackableState(securitySheet !== null, () => setSecuritySheet(null));
  const [isOtherTyping, setIsOtherTyping] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showProfileView, setShowProfileView] = useState(false);
  useBackableState(showProfileView, () => setShowProfileView(false));
  const [mediaViewer, setMediaViewer] = useState<{ urls: string[]; index: number; photoUrls: Set<string> } | null>(null);
  useBackableState(mediaViewer !== null, () => setMediaViewer(null));
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  // Throttle typing broadcasts — fire at most once per 2500ms
  const lastTypingBroadcast = useRef<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isTextareaOverflowing, setIsTextareaOverflowing] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const audioChunks = useRef<Blob[]>([]);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const recordingDurationRef = useRef(0);
  recordingDurationRef.current = recordingDuration;
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const [showSweetKeyboard, setShowSweetKeyboard] = useState(false);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<Blob | null>(null);
  const [isRecordingVideoNote, setIsRecordingVideoNote] = useState(false);
  // Length, size and a tiny preview of the picked/recorded video, read right away so sending is instant.
  const videoInfoRef = useRef<{ blob: Blob; info: Promise<VideoInfo> } | null>(null);
  const rememberVideo = (blob: Blob) => { videoInfoRef.current = { blob, info: readVideoInfo(blob) }; };
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const videoChunksRef = useRef<Blob[]>([]);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedDoc, setSelectedDoc] = useState<File | null>(null);
  const { activeCall, localStream, remoteStream, startCall, acceptCall, rejectCall, hangUp } = useCall(chatId, user?.id);

  // ─── Centralized reaction state for all messages in this room ───────────────
  // Shape: { [messageId]: { reactions: Reaction[], userMap: Record<string,string> } }
  const [messageReactions, setMessageReactions] = useState<Record<string, MessageReactionState>>({});

  const latestChatIdRef = useRef<string | undefined>(chatId);
  latestChatIdRef.current = chatId;

  useEffect(() => {
    if (chatId && user) {
      // ChatWindow is reused across chats (not remounted), so reset the
      // pagination + reply-parent state that would otherwise leak from the
      // previous chat.
      hasMoreOlderRef.current = true;
      loadingOlderRef.current = false;
      didInitialScrollRef.current = false;
      initialReadyRef.current = false;
      stickToBottomRef.current = true;
      openUnreadAnchorRef.current = null;
      isAutoScrollingRef.current = false;
      prevLastIdRef.current = null;
      setReplyParents({});
      setHighlightedMessageId(null);
      setUnreadDividerId(null);
      hydrateThenLoad(chatId);
    }
  }, [chatId, user]);

  // ─── Locked-chat gate ───────────────────────────────────────────────────────
  // Every locked chat is verified HERE, however it was opened (vault panel,
  // friends list, new-chat screen, a profile). Checking only in the vault
  // panel let every other path open a locked chat with no PIN at all.
  // Keyed on the resolved chat id (chatInfo.id), since `chatId` can be a
  // friend's user id that only resolves to the room id while loading.
  // locked: null = still checking.
  const [vaultLock, setVaultLock] = useState<{ chatId: string; locked: boolean | null; unlocked: boolean } | null>(null);
  const [showVaultGate, setShowVaultGate] = useState(true);
  const resolvedChatId = chatInfo?.id;
  useEffect(() => {
    if (!resolvedChatId || !user?.id) return;
    const id = resolvedChatId;
    const uid = user.id;
    let cancelled = false;
    // Already verified by the vault panel a moment ago → don't ask twice.
    let unlocked = consumeChatAccess(id);
    setShowVaultGate(true);

    (async () => {
      // Vault set to "Unprotected" → nothing to verify. Decided here, before
      // anything renders, so the locked placeholder doesn't blink up first.
      if (!unlocked) {
        const vault = peekVault(uid) ?? await getCachedVault(uid);
        if (vault?.chat_security_type === 'none') unlocked = true;
      }

      // Cache first so a known-locked chat is covered instantly (and offline).
      const cached = await localDB.chats.get(id);
      if (cancelled) return;
      setVaultLock({ chatId: id, locked: cached ? !!cached.is_locked : null, unlocked });

      const { data, error } = await supabase
        .from('chat_participants')
        .select('is_locked')
        .eq('chat_id', id)
        .eq('user_id', uid)
        .maybeSingle();
      if (cancelled) return;
      setVaultLock((prev) => {
        if (!prev || prev.chatId !== id) return prev;
        // Offline with nothing cached: no way to know, and nothing cached
        // to protect either — don't leave the user stuck on a spinner.
        if (error) return prev.locked === null ? { ...prev, locked: false } : prev;
        return { ...prev, locked: !!data?.is_locked };
      });
    })();

    return () => { cancelled = true; };
  }, [resolvedChatId, user?.id]);

  const vaultLockCurrent = vaultLock && chatInfo && vaultLock.chatId === chatInfo.id ? vaultLock : null;
  const vaultChecking = !!chatInfo && (!vaultLockCurrent || vaultLockCurrent.locked === null);
  const vaultLocked = !!vaultLockCurrent?.locked && !vaultLockCurrent.unlocked;
  const chatHidden = vaultChecking || vaultLocked;
  // Read through a ref by markMessagesAsRead: it's also called from realtime
  // handlers set up earlier, which would otherwise see a stale value.
  const chatHiddenRef = useRef(chatHidden);
  chatHiddenRef.current = chatHidden;

  // Messages only count as read once they can actually be seen — not while
  // a locked chat sits behind its PIN screen. This catches up the moment
  // it's unlocked (or the lock check clears for a normal chat).
  // The other person's key state (3e-b): checked once the chat is known to be
  // encrypted. Direct chats with someone else only (not Saved Messages, not
  // the official chat).
  const otherUserId = chatInfo?.otherUser?.id;
  const loadSecurity = useCallback(async () => {
    const id = chatInfo?.id;
    if (!id || !user?.id || !otherUserId || otherUserId === user.id || isOfficialChatId(id) || isSelfChatId(id)) return;
    try {
      const s = await contactSecurity(user.id, otherUserId);
      if (latestChatIdRef.current === chatId) setSecurity(s);
    } catch {
      /* offline: keep the last answer */
    }
  }, [chatInfo?.id, user?.id, otherUserId, chatId]);
  useEffect(() => {
    if (e2eState?.kind === 'ready') loadSecurity();
  }, [e2eState?.kind, loadSecurity]);

  // Also whenever the shown messages change (new ones arrived, the cache
  // loaded): the marker only moves when there's something newer, and the
  // server write is limited to one per 3 s (receipts.ts).
  useEffect(() => {
    if (!chatHidden && chatInfo?.id) markMessagesAsRead();
  }, [chatHidden, chatInfo?.id, messages]);

  // Can this chat send encrypted messages? Checked when the chat opens (and
  // again when the connection returns: the other person may have activated).
  useEffect(() => {
    const id = chatInfo?.id;
    if (!id || !user?.id) return;
    let alive = true;
    const check = () => {
      if (!navigator.onLine) return;
      chatE2eState(user.id, id).then((s) => { if (alive) setE2eState(s); }).catch(() => { /* offline: keep the last answer */ });
    };
    // The saved answer first (offline-first rule), then the server's.
    setE2eState(cachedChatE2eState(user.id, id));
    const other = chatInfo?.otherUser?.id;
    setSecurity(other && other !== user.id && !isSelfChatId(id) && !isOfficialChatId(id) ? cachedContactSecurity(user.id, other) : null);
    setSecuritySheet(null);
    check();
    window.addEventListener('online', check);
    window.addEventListener('sweet-activated', check);
    return () => {
      alive = false;
      window.removeEventListener('online', check);
      window.removeEventListener('sweet-activated', check);
    };
  }, [chatInfo?.id, user?.id]);

  async function hydrateThenLoad(requestedChatId: string) {
    // Cache-first: if we've opened this chat before (including "switching
    // back" to one already visited this session), paint the header instantly
    // from localDB instead of blanking the screen for another 1-2s round trip
    // to Supabase. loadChat() still runs right after to quietly reconcile
    // with the network — this is the exact same pattern ChatList uses.
    const cached = await localDB.chats.get(requestedChatId);

    // If the user has already switched to a different chat while this await
    // was in flight, this response is stale — applying it would show the
    // wrong chat's info for a moment, which is the bug being fixed here.
    if (latestChatIdRef.current !== requestedChatId) return;

    if (cached) {
      setChatInfo({
        id: cached.id,
        type: cached.type,
        name: cached.name,
        otherUser: cached.other_user_id ? {
          id: cached.other_user_id,
          display_name: cached.other_user_name || '',
          avatar_url: cached.other_user_avatar || null,
          last_seen: cached.other_user_last_seen || '',
        } : undefined,
      });
      setLoading(false);
    } else {
      // Genuinely never seen this chat before (brand new chat, or first
      // device/browser) — nothing to show yet, so a real loading state here
      // is correct rather than a bug.
      setLoading(true);
      setChatInfo(null);
    }

    loadChat(requestedChatId);
  }


  // Scroll management on every messages change:
  //  - after prepending an older page, keep the viewport anchored,
  //  - before the one-time initial positioning happens, do nothing (that's
  //    handled imperatively in loadMessages so opening is instant, not a
  //    top-to-bottom animation),
  //  - after that, smooth-scroll to the bottom only for genuinely NEW messages
  //    appended at the end (not edits, reconciles, or reaction updates).
  // Flag our own scrolls so the scroll handler doesn't treat them as the user
  // scrolling. Held for a short window so the resulting scroll event is caught.
  const markAutoScroll = useCallback(() => {
    isAutoScrollingRef.current = true;
    if (autoScrollTimerRef.current) clearTimeout(autoScrollTimerRef.current);
    autoScrollTimerRef.current = setTimeout(() => { isAutoScrollingRef.current = false; }, 120);
  }, []);

  // Jump the scroll to the very bottom instantly.
  const pinToBottom = useCallback(() => {
    const c = messagesContainerRef.current;
    if (c) { markAutoScroll(); c.scrollTop = c.scrollHeight; }
  }, [markAutoScroll]);

  // Center the currently-anchored unread divider in the viewport.
  const centerOnUnread = useCallback(() => {
    const c = messagesContainerRef.current;
    const id = openUnreadAnchorRef.current;
    if (!c || !id) return;
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    markAutoScroll();
    c.scrollTop = Math.max(0, el.offsetTop - c.clientHeight / 2);
  }, [markAutoScroll]);

  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    if (justPrependedRef.current && container) {
      container.scrollTop = container.scrollHeight - prevScrollHeightRef.current;
      justPrependedRef.current = false;
      return;
    }

    // One-time positioning when a chat opens (after the authoritative load), no
    // animation. We (re)apply it now AND across the next few frames/timeouts
    // because avatars and image/gif bubbles finish loading a moment later and
    // grow the content — without the repeats, that late growth would strand the
    // view. onLoadCapture on the container keeps re-applying too.
    if (!didInitialScrollRef.current) {
      if (!initialReadyRef.current || messages.length === 0 || !container) return;
      didInitialScrollRef.current = true;

      const hasUnread = !!(unreadDividerId && document.getElementById(`msg-${unreadDividerId}`));
      if (hasUnread) {
        // Land the "Unread messages" divider around the middle of the screen —
        // some read context above, the new messages below — instead of at the
        // very bottom.
        stickToBottomRef.current = false;
        openUnreadAnchorRef.current = unreadDividerId!;
        centerOnUnread();
        requestAnimationFrame(centerOnUnread);
        setTimeout(centerOnUnread, 100);
        setTimeout(centerOnUnread, 300);
        setTimeout(centerOnUnread, 600);
        // Stop holding the anchor once content has settled (or the user scrolls,
        // handled in the scroll listener).
        setTimeout(() => { openUnreadAnchorRef.current = null; }, 1200);
      } else {
        // No unread → land at the very bottom (newest messages).
        stickToBottomRef.current = true;
        const pinIfSticking = () => { if (stickToBottomRef.current) pinToBottom(); };
        pinToBottom();
        requestAnimationFrame(pinIfSticking);
        setTimeout(pinIfSticking, 100);
        setTimeout(pinIfSticking, 300);
        setTimeout(pinIfSticking, 600);
      }
      prevLastIdRef.current = messages[messages.length - 1]?.id ?? null;
      return;
    }

    // After the initial open, scroll to the bottom for a genuinely NEW message
    // at the end — but only if the user is currently at the bottom (don't yank
    // them down while they're reading history higher up).
    const lastId = messages.length ? messages[messages.length - 1].id : null;
    if (lastId && lastId !== prevLastIdRef.current && stickToBottomRef.current) {
      scrollToBottom();
    }
    prevLastIdRef.current = lastId;
    // chatHidden: the message list isn't mounted behind the vault gate, so
    // the initial scroll has to run again once it's unlocked.
  }, [messages, unreadDividerId, pinToBottom, centerOnUnread, chatHidden]);

  useEffect(() => {
    if (!chatInfo?.otherUser?.id) return;

    const profileSubscription = supabase
      .channel(`header-status-${chatInfo.otherUser.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${chatInfo.otherUser.id}`,
        },
        (payload) => {
          setChatInfo((prev) => {
            if (!prev || !prev.otherUser) return prev;
            return {
              ...prev,
              otherUser: {
                ...prev.otherUser,
                last_seen: payload.new.last_seen,
              },
            };
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(profileSubscription);
    };
  }, [chatInfo?.otherUser?.id]);

  useEffect(() => {
    let stream: MediaStream | null = null;

    if (isRecordingVideoNote) {
      const startCamera = async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user' },
            audio: true
          });

          const videoElement = document.getElementById('full-screen-video') as HTMLVideoElement;
          if (videoElement) {
            videoElement.srcObject = stream;
            await videoElement.play();
          }

          videoChunksRef.current = [];
          const recorder = new MediaRecorder(stream);

          recorder.ondataavailable = (e) => {
            if (e.data.size > 0) videoChunksRef.current.push(e.data);
          };

          recorder.onstop = () => {
            const videoBlob = new Blob(videoChunksRef.current, { type: 'video/mp4' });
            rememberVideo(videoBlob);
            setSelectedVideo(videoBlob);
            setVideoPreview(URL.createObjectURL(videoBlob));
          };

          recorder.start();
          mediaRecorderRef.current = recorder;
        } catch (err) {
          showError("Please allow camera and microphone access!");
          setIsRecordingVideoNote(false);
        }
      };
      startCamera();
    }

    return () => {
      if (stream) stream.getTracks().forEach(track => track.stop());
    };
  }, [isRecordingVideoNote]);

  async function loadChat(requestedChatId: string) {
    if (!user || !requestedChatId) return;

    const cachedForThisChat = await localDB.chats.get(requestedChatId);
    const isStale = () => latestChatIdRef.current !== requestedChatId;

    try {
      // Saved Messages: always the single `self-<uid>` chat. Handled here so
      // it can never fall through to the "treat the id as a friend's user
      // id" fallback below, which used to mint a second, separate
      // `<uid>_self-<uid>` chat whenever the self chat wasn't visible yet.
      if (isSelfChatId(requestedChatId)) {
        if (requestedChatId !== selfChatId(user.id)) return; // someone else's self chat — never open
        let avatarUrl = cachedForThisChat?.avatar_url ?? null;
        if (navigator.onLine) {
          try {
            await ensureSelfChat(user.id);
            const { data: row } = await supabase
              .from('chats')
              .select('avatar_url')
              .eq('id', requestedChatId)
              .maybeSingle();
            if (row) avatarUrl = row.avatar_url ?? null;
          } catch (e) {
            // Still open it — sends queue offline-style and the next
            // open/list load retries the repair.
            console.warn('Saved Messages sync failed:', e);
          }
        }
        if (isStale()) return;
        setChatInfo({ id: requestedChatId, type: 'direct', name: SELF_CHAT_NAME });
        await localDB.upsertChat({
          ...cachedForThisChat,
          id: requestedChatId,
          type: 'direct',
          name: SELF_CHAT_NAME,
          avatar_url: avatarUrl,
        });
        return;
      }

      let { data: chat } = await supabase.from('chats').select('*').eq('id', requestedChatId).maybeSingle();

      // A one-to-one chat (`<id>_<id>`, me in it) the server doesn't show yet, or
      // a bare user id (open a DM with that person): make sure the chat and both
      // people in it exist, then load it. Repairs half-made chats too
      // (lib/directChat.ts, bug found 2026-11-28). Never for our own id.
      if (!chat) {
        const looksLikeUserId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedChatId);
        const parts = requestedChatId.split('_');
        const other = looksLikeUserId
          ? requestedChatId
          : parts.length === 2 && parts.includes(user.id) && parts[0] !== parts[1] && requestedChatId === directChatId(parts[0], parts[1])
            ? parts.find((p) => p !== user.id)!
            : null;
        if (!other || other === user.id) return;
        try {
          const id = await ensureDirectChat(user.id, other);
          ({ data: chat } = await supabase.from('chats').select('*').eq('id', id).maybeSingle());
        } catch (e) {
          console.warn('Could not repair the chat:', e);
        }
        if (!chat || isStale()) return;
      }

      let chatData: ChatInfo = { id: chat.id, type: chat.type, name: chat.name || 'Chat' };

      const { data: participantData, error: partError } = await supabase
        .from('chat_participants')
        .select('user_id')
        .eq('chat_id', chat.id)
        .neq('user_id', user.id)
        .maybeSingle();

      if (partError) console.error("Participant fetch error:", partError);

      if (participantData?.user_id) {
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('id, display_name, avatar_url, last_seen')
          .eq('id', participantData.user_id)
          .single();

        if (profile && !profileError) {
          chatData.otherUser = {
            id: profile.id,
            display_name: profile.display_name,
            avatar_url: profile.avatar_url,
            last_seen: profile.last_seen
          };
        }
      }

      if (isStale()) return; // a newer chat switch happened while these queries were in flight

      setChatInfo(chatData);

      // Seed/refresh the cache so this chat opens instantly next time too —
      // not just chats ChatList happened to fetch first. Flattened shape to
      // match LocalChat (see the earlier bug where a nested `otherUser`
      // object silently corrupted this same cache).
      await localDB.upsertChat({
        id: chatData.id,
        type: chatData.type,
        name: chatData.name,
        avatar_url: (chat as any)?.avatar_url ?? null,
        last_message_content: cachedForThisChat?.last_message_content,
        last_message_time: cachedForThisChat?.last_message_time,
        other_user_id: chatData.otherUser?.id,
        other_user_name: chatData.otherUser?.display_name,
        other_user_avatar: chatData.otherUser?.avatar_url,
        other_user_last_seen: chatData.otherUser?.last_seen,
      });
    } catch (error) {
      console.error('Error in loadChat:', error);
      // Only surface this if the user is left with nothing to look at —
      // if a cached version already painted, a quiet background
      // reconciliation failure isn't worth interrupting them for.
      if (!cachedForThisChat && !isStale()) {
        showError("Couldn't load this chat. Check your connection.");
      }
    } finally {
      if (!isStale()) setLoading(false);
    }
  }

  // ─── Encrypted reactions (3c-a): one locked row per person per chat ─────────
  // Everyone's reactions in this chat, unlocked on this device. The server
  // can't see which message or which emoji.
  const reactionsByUserRef = useRef<Map<string, ReactionMap>>(new Map());
  const reactionsLoadRef = useRef<{ chatId: string; at: number } | null>(null);

  const showReactionState = useCallback(() => {
    if (!user?.id || !chatInfo?.id) return;
    const byUser = new Map(reactionsByUserRef.current);
    // My reactions waiting to be sent (offline) still show.
    let mine = byUser.get(user.id) ?? {};
    for (const q of queuedReactions(user.id, chatInfo.id)) mine = applyReaction(mine, q.messageId, q.emoji);
    byUser.set(user.id, mine);
    setMessageReactions(summarise(byUser, user.id) as Record<string, MessageReactionState>);
  }, [user?.id, chatInfo?.id]);

  // Called after messages load; one small request for the whole chat (skipped
  // if it already ran for this chat in the last 2 s).
  const loadAllReactions = useCallback(async (_msgs?: MessageType[]) => {
    const chatId = chatInfo?.id;
    if (!chatId || !user?.id || !navigator.onLine) { showReactionState(); return; }
    const last = reactionsLoadRef.current;
    if (last && last.chatId === chatId && Date.now() - last.at < 2000) return;
    reactionsLoadRef.current = { chatId, at: Date.now() };
    try {
      const byUser = await loadChatReactions(user.id, chatId);
      if (chatInfo?.id !== chatId) return;
      reactionsByUserRef.current = byUser;
      showReactionState();
    } catch (err) {
      console.error('Error loading reactions:', err);
    }
  }, [user?.id, chatInfo?.id, showReactionState]);

  const handleInitiateCall = async (type: 'audio' | 'video') => {
    if (!chatInfo?.otherUser || !user) return;
    try {
      await startCall(type);
    } catch (err) {
      console.error('Failed to start call:', err);
      showError("Couldn't start the call. Check camera/microphone permissions.");
    }
  };

  async function loadMessages() {
    if (!chatInfo?.id) return;

    // Stage 4 — opening a chat is a LOCAL read. localDB is kept continuously
    // current by the app-wide message sync (useMessageSync), the launch/
    // reconnect catch-up (awaited behind the splash on launch, silent on
    // reconnect), and this chat's own realtime subscription. So tapping a chat
    // you already have opens instantly with NO network fetch. We only hit the
    // network the FIRST time a chat is opened on this device (nothing cached
    // yet) to download its recent history once — after that it stays local.
    // Older pages still load on scroll-up (loadOlderMessages); reconnect
    // reconciles the recent window.
    const hidden = loadHiddenMessageIds();
    // First received message after my "read up to here" marker = where the
    // "Unread messages" divider goes. The marker is read BEFORE this open
    // moves it forward.
    const mine = await localMarker(chatInfo.id);
    const mineAt = mine ? Date.parse(mine.at) : -Infinity;
    const firstUnreadId = (list: MessageType[]) =>
      list.find((m) => m.sender_id !== user?.id && m.id !== mine?.id && Date.parse(m.created_at) > mineAt)?.id ?? null;

    try {
      const localMessages = await localDB.messages
        .where('chat_id')
        .equals(chatInfo.id)
        .sortBy('created_at');

      const recentLocal = localMessages.slice(-MESSAGE_PAGE_SIZE).filter((m) => !hidden.has(m.id));

      if (recentLocal.length > 0) {
        // Have it locally → render instantly from cache (no history refetch).
        setMessages(recentLocal);
        loadAllReactions(recentLocal);
        // If the cache holds a full page or more, there may be older pages;
        // loadOlderMessages self-corrects (and can still reach the network) if
        // it turns out there aren't.
        hasMoreOlderRef.current = localMessages.length >= MESSAGE_PAGE_SIZE;
        setUnreadDividerId(firstUnreadId(recentLocal));
        initialReadyRef.current = true;
        // Guaranteed top-up: the local cache is shown immediately, but a
        // message that arrived moments before opening (while on the chat list)
        // may not have been written to localDB yet by the background sync — and
        // this chat's realtime subscription can't replay it. So fetch ONLY
        // messages newer than our newest cached one and append them. This is
        // not a history refetch (it returns nothing in the common case); it's
        // the deterministic guarantee that opening a chat is never stale.
        topUpNewerMessages(recentLocal[recentLocal.length - 1]?.created_at ?? null);
        return;
      }

      // Nothing cached for this chat yet — first-ever open on this device.
      // Download the recent window once; from here on it's served from cache.
      if (!navigator.onLine) {
        initialReadyRef.current = true; // nothing to show offline; don't block positioning
        return;
      }

      const { data, error } = await supabase
        .from('messages')
        .select('*, profiles(display_name, avatar_url, username)')
        .eq('chat_id', chatInfo.id)
        .order('created_at', { ascending: false })
        .limit(MESSAGE_PAGE_SIZE);

      if (!error && data) {
        const opened = (await decryptMessages(user!.id, data as any)) as unknown as MessageType[];
        const recent = [...opened].reverse().filter((m) => !hidden.has(m.id)); // ascending for display, minus locally-hidden
        setMessages(recent);
        await localDB.messages.bulkPut(recent);
        loadAllReactions(recent);
        hasMoreOlderRef.current = data.length === MESSAGE_PAGE_SIZE;
        setUnreadDividerId(firstUnreadId(recent));
      }
      initialReadyRef.current = true;
    } catch (error) {
      console.error('Error loading messages:', error);
      initialReadyRef.current = true;
    }
  }

  // Fetch only messages NEWER than `since` for the open chat and append them.
  // Deterministically catches a message that arrived just before opening (which
  // the local cache and the chat's own realtime subscription can both miss).
  // Tiny query — returns nothing in the normal case — not a history refetch.
  async function topUpNewerMessages(since: string | null) {
    if (!since || !chatInfo?.id || !navigator.onLine) return;
    try {
      const { data, error } = await supabase
        .from('messages')
        .select('*, profiles(display_name, avatar_url, username)')
        .eq('chat_id', chatInfo.id)
        .gt('created_at', since)
        .order('created_at', { ascending: true });
      if (error || !data || data.length === 0) return;

      const hidden = loadHiddenMessageIds();
      const opened = (await decryptMessages(user!.id, data as any)) as unknown as MessageType[];
      const fresh = opened.filter((m) => !hidden.has(m.id));
      if (fresh.length === 0) return;

      await localDB.messages.bulkPut(fresh);
      setMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        const toAdd = fresh.filter((m) => !ids.has(m.id));
        return toAdd.length ? [...prev, ...toAdd] : prev;
      });
      loadAllReactions(fresh);
      markMessagesAsRead(fresh);
    } catch (err) {
      console.warn('Message top-up failed:', err);
    }
  }

  // Moves my locked "read up to here" marker (3d) to the newest message from
  // the other person. Saved on this phone at once; the server copy is sent at
  // most every 3 s (receipts.ts). `extra` = messages not in state yet (a live
  // event that hasn't rendered).
  async function markMessagesAsRead(extra?: MessageType[]) {
    if (!chatInfo?.id || !user) return;
    // Behind the vault gate (or still checking): the other person must not
    // see "read" for messages nobody has unlocked.
    if (chatHiddenRef.current) return;
    const chatId = chatInfo.id;
    let newest: MessageType | null = null;
    for (const m of [...messagesRef.current, ...(extra ?? [])]) {
      if (m.chat_id !== chatId || m.sender_id === user.id) continue;
      if (!newest || Date.parse(m.created_at) > Date.parse(newest.created_at)) newest = m;
    }
    if (!newest) return;
    try {
      await markRead(user.id, chatId, { at: newest.created_at, id: newest.id });
    } catch (err) {
      console.warn('Read marker not saved:', err);
    }
  }

  function subscribeToMessages() {
    if (!chatInfo?.id) return;

    const channel = supabase
      .channel(`chat_messages:${chatInfo.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `chat_id=eq.${chatInfo.id}`,
        },
        async (payload) => {
          const rawNewRecord = payload.new as any;

          const { data, error } = await supabase
            .from('messages')
            .select('*, profiles(display_name, avatar_url, username)')
            .eq('id', rawNewRecord.id)
            .single();

          if (data && !error) {
            const incomingMsg = (await decryptMessage(user!.id, data as any)) as unknown as MessageType;
            setMessages((prev) => {
              const exists = prev.find((m) => m.id === incomingMsg.id);
              if (exists) return prev.map((m) => (m.id === incomingMsg.id ? incomingMsg : m));
              return [...prev, incomingMsg];
            });
            if (incomingMsg.sender_id !== user?.id) markMessagesAsRead([incomingMsg]);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `chat_id=eq.${chatInfo.id}`,
        },
        async (payload) => {
          const changed = (await decryptMessage(user!.id, payload.new as any)) as any;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === changed.id ? { ...m, ...changed, profiles: m.profiles } : m
            )
          );
        }
      )
      .subscribe((status) => {
        console.log("REALTIME_STATUS:", status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }

  // ─── ONE room-level subscription replaces N per-message subscriptions ────────
  function subscribeToReactions() {
    if (!chatInfo?.id) return;

    // Only THIS chat's reaction rows, unlocked straight from the live event.
    const chatId = chatInfo.id;
    const channel = supabase
      .channel(`room-reactions:${chatId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_reactions', filter: `chat_id=eq.${chatId}` },
        async (payload) => {
          if (!user?.id) return;
          if (payload.eventType === 'DELETE') {
            const gone = (payload.old as { user_id?: string })?.user_id;
            if (gone) reactionsByUserRef.current.delete(gone);
          } else {
            const row = payload.new as Parameters<typeof openReactionRow>[1];
            const map = await openReactionRow(user.id, row);
            if (map) reactionsByUserRef.current.set(row.user_id, map);
          }
          showReactionState();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }

  // ─── Ticks (3d): the other person's locked "read up to here" marker ─────────
  // Only ever moves forward on screen (an older row can't take ticks away).
  function showOthersRead(chatId: string, marker: ReadMarker) {
    if (user?.id) saveOthersRead(user.id, chatId, marker);
    setOthersRead((prev) => {
      const cur = prev && prev.chatId === chatId ? prev.marker : null;
      const best = furthest(cur, marker);
      return best === cur && prev ? prev : { chatId, marker: best! };
    });
  }

  async function loadOthersRead(chatId: string) {
    if (!user?.id || !canHaveReceipts(chatId)) return;
    try {
      const byUser = await loadOthersReceipts(user.id, chatId);
      // Direct chats: one other person (groups don't exist yet).
      for (const marker of byUser.values()) showOthersRead(chatId, marker);
    } catch (err) {
      console.warn('Read ticks not loaded:', err);
    }
  }

  function subscribeToReceipts() {
    if (!chatInfo?.id || !user?.id || !canHaveReceipts(chatInfo.id)) return;
    const chatId = chatInfo.id;
    const me = user.id;
    const channel = supabase
      .channel(`room-receipts:${chatId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_receipts', filter: `chat_id=eq.${chatId}` },
        async (payload) => {
          if (payload.eventType === 'DELETE') return;
          const row = payload.new as ReceiptRow;
          if (row.user_id === me) return; // my own marker: the chat list handles it
          const marker = await openReceiptRow(me, row);
          if (marker) showOthersRead(chatId, marker);
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }

  function subscribeToTyping() {
    if (!chatInfo?.id) return;

    const channel = supabase
      .channel(`typing:${chatInfo.id}`)
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload.userId !== user?.id) {
          setIsOtherTyping(true);
          if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
          typingTimeoutRef.current = setTimeout(() => setIsOtherTyping(false), 3000);
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }

  // Every picked photo goes through here: shrunk once on pick (see
  // lib/imageCompression), so the preview, the upload and the saved copy
  // are all the small version.
  async function pickImage(file: File) {
    if (unactivatedRef.current) { showError(NO_MEDIA_TEXT); return; }
    const compressed = await compressImage(file);
    if (compressed.size > LOCKED_MEDIA_MAX_REAL_BYTES) { showError(new MediaTooBigError().message); return; }
    setSelectedFile(compressed);
    const reader = new FileReader();
    reader.onloadend = () => setImagePreview(reader.result as string);
    reader.readAsDataURL(compressed);
  }

  const handleSendMessage = useCallback(async (e: React.FormEvent | React.KeyboardEvent, doc?: File, location?: string) => {
    e.preventDefault();

    // A location (Phase 4 A1) is its own message type; its content is a geo URI
    // (lib/map/geo). It doesn't touch the typed draft or any picked attachment.
    const messageContent = location ?? newMessage.trim();

    // Edit branch: the composer is editing an existing text message rather
    // than sending a new one. Update in place (content + is_edited) instead
    // of inserting — the other person gets it live via the UPDATE realtime
    // listener, and the "• Edited" footer lights up from is_edited.
    if (editingMessage && user && chatInfo && !location) {
      if (!messageContent) return; // don't allow saving an empty edit
      const messageId = editingMessage.id;
      learnFromMessage(messageContent);
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, content: messageContent, is_edited: true } : m))
      );
      setNewMessage('');
      setEditingMessage(null);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
      try {
        const original = await localDB.messages.get(messageId);
        await localDB.messages.update(messageId, { content: messageContent, is_edited: true });
        // An edit gets a fresh lock (next step of the chain) and a new signature.
        const { error } = await writeWithFreshKey(
          () => messageFields(user.id, chatInfo.id, messageId, {
            type: original?.type || 'text',
            content: messageContent,
            replyToId: original?.reply_to_id ?? null,
          }),
          (fields) => supabase
            .from('messages')
            .update({ ...fields, is_edited: true })
            .eq('id', messageId)
            .eq('sender_id', user.id),
          chatInfo.id,
        );
        if (error) throw error;
      } catch (err) {
        console.error('Failed to edit message:', err);
        showError("Couldn't edit the message.");
      }
      return;
    }

    if (e2eState?.kind === 'me_unactivated' && messageContent.length > UNACTIVATED_MAX_CHARS) {
      showError(`Accounts that aren’t activated can send up to ${UNACTIVATED_MAX_CHARS} characters. Shorten it, or activate your account.`);
      return;
    }
    const isLocation = location != null;
    if (e2eState?.kind === 'me_unactivated' && (isLocation || selectedFile || audioBlob || selectedVideo || selectedDoc || doc)) {
      showError(NO_MEDIA_TEXT);
      return;
    }
    if (messageContent && !isLocation) learnFromMessage(messageContent);
    if ((!messageContent && !selectedFile && !audioBlob && !selectedVideo && !selectedDoc) || !user || !chatInfo) return;

    // A location never carries the picked attachments with it (they stay in the composer).
    const videoToUpload = isLocation ? null : selectedVideo;
    const videoUrlPreview = videoPreview;
    const tempId = crypto.randomUUID();
    const fileToUpload = isLocation ? null : selectedFile;
    const voiceToUpload = isLocation ? null : audioBlob;
    const voicePreview = recordedAudioUrl;
    const docToUpload = isLocation ? undefined : (doc || selectedDoc);
    const replyToId = replyingTo?.id ?? null;

    // Photos, voice notes and documents are locked on this phone before they leave (Phase 4 4b / 4c). The file's
    // id and key are made NOW and kept with the queued message, so a retry locks the identical file.
    // (Videos stay on the old plain path until step 4d.)
    const lockKind: 'image' | 'voice' | 'file' | 'video' | null = isLocation ? null : videoToUpload ? 'video' : voiceToUpload ? 'voice' : docToUpload ? 'file' : fileToUpload ? 'image' : null;
    const lockSource: Blob | null = lockKind === 'video' ? videoToUpload : lockKind === 'voice' ? voiceToUpload : lockKind === 'file' ? docToUpload ?? null : lockKind === 'image' ? fileToUpload : null;
    const lockIds = lockSource ? newFileIds() : null;
    const photoInfo = lockKind === 'image' && fileToUpload ? await readPhotoInfo(fileToUpload) : null;
    const vInfo: VideoInfo | null = lockKind === 'video' && videoToUpload
      ? await (videoInfoRef.current?.blob === videoToUpload ? videoInfoRef.current.info : readVideoInfo(videoToUpload))
      : null;
    const lockRef: MediaRef | null = lockSource && lockIds ? makeMediaRef({
      chatId: chatInfo.id,
      ids: lockIds,
      size: lockSource.size,
      mime: lockKind === 'image' ? (lockSource.type || 'image/jpeg') : lockKind === 'video' ? (lockSource.type || 'video/mp4') : lockSource.type,
      width: photoInfo?.width ?? vInfo?.width,
      height: photoInfo?.height ?? vInfo?.height,
      preview: photoInfo?.preview ?? vInfo?.preview,
      duration: lockKind === 'voice' ? recordingDurationRef.current : vInfo?.duration,
    }) : null;

    const tempMessage: MessageType = {
      id: tempId,
      chat_id: chatInfo.id,
      sender_id: user.id,
      content: docToUpload ? docToUpload.name : (voiceToUpload ? "Voice Note" : (messageContent || null)),
      type: isLocation ? "location" : videoToUpload ? "video" : voiceToUpload ? "voice" : docToUpload ? "file" : (fileToUpload ? "image" : "text"),
      media_url: isLocation ? null : videoToUpload ? videoUrlPreview : voiceToUpload ? voicePreview : imagePreview,
      media_ref: lockRef,
      reply_to_id: replyToId,
      is_edited: false,
      is_deleted: false,
      created_at: new Date().toISOString(),
      delivery_status: "sending",
      profiles: {
        display_name: user.user_metadata?.display_name || "You",
        avatar_url: user.user_metadata?.avatar_url || null,
        username: user.user_metadata?.username || "you"
      }
    };

    setMessages(prev => [...prev, tempMessage]);
    if (!isLocation) {
      setNewMessage("");
      setImagePreview(null);
      setAudioBlob(null);
      setSelectedFile(null);
      setVideoPreview(null);
      setSelectedVideo(null);
      setSelectedDoc(null);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }
    setReplyingTo(null);

    // Save the optimistic message right away so it survives a reload even if
    // the app closes mid-send, before we know whether it'll succeed.
    await localDB.messages.put(tempMessage);

    const messageType = isLocation ? "location" : videoToUpload ? "video" : voiceToUpload ? "voice" : docToUpload ? "file" : (fileToUpload ? "image" : "text");
    const mediaBlob: Blob | undefined = docToUpload || fileToUpload || voiceToUpload || videoToUpload || undefined;
    const mediaFileName =
      docToUpload?.name ||
      fileToUpload?.name ||
      (videoToUpload as any)?.name ||
      (voiceToUpload ? `${tempId}.wav` : undefined);

    async function queueForLater(reason: unknown) {
      console.error("Send failed, queueing for retry:", reason);
      await queuePendingMessage({
        id: tempId,
        chat_id: chatInfo!.id,
        sender_id: user!.id,
        content: messageContent || (docToUpload ? docToUpload.name : (voiceToUpload ? "Voice Note" : null)),
        message_type: messageType,
        media_blob: mediaBlob,
        media_file_name: mediaFileName,
        media_ref: lockRef ?? undefined,
        reply_to_id: replyToId,
        created_at: tempMessage.created_at,
        attempts: 0,
        last_error: null,
      });
      setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, delivery_status: 'pending' } : m)));
    }

    if (!navigator.onLine) {
      // Don't even attempt the network — go straight to the outbox.
      await queueForLater(new Error('Offline'));
      if (!isLocation) {
        setAudioBlob(null);
        setRecordedAudioUrl(null);
        setRecordingDuration(0);
      }
      return;
    }

    try {
      let finalMediaUrl: string | null = null;

      if (lockRef && lockSource && lockIds) {
        // Locked on this phone, uploaded as locked bytes only. The id below is a LOCAL name for our own
        // copy (never written to the server: media_url stays empty, the reference is inside the lock).
        await lockAndUpload(lockSource, lockIds, {
          chatId: chatInfo.id,
          mime: lockRef.mime,
          width: lockRef.width,
          height: lockRef.height,
          preview: lockRef.preview,
          yieldEvery: yieldEveryFor(perfRef.current),
        });
        finalMediaUrl = lockedSrc(lockRef.path);
        registerMediaRef(finalMediaUrl, lockRef);
        // A photo: keep our own copy so the sender never downloads it. (Voice notes and documents are not kept
        // in the photo cache; a voice note plays from its preview until the chat is reopened.)
        if (lockKind === 'image') void saveMediaBlob(finalMediaUrl, lockSource, chatInfo.id);
      }

      // Locked on this phone before it leaves (encryption step 3b).
      const { error } = await writeWithFreshKey(
        () => messageFields(user.id, chatInfo.id, tempId, {
          type: messageType,
          content: messageContent || (docToUpload ? docToUpload.name : (voiceToUpload ? "Voice Note" : null)),
          replyToId: replyToId,
          fileName: docToUpload?.name ?? null,
          mediaUrl: null,
          media: lockRef,
        }),
        (fields) => supabase.from("messages").insert({
          id: tempId,
          chat_id: chatInfo.id,
          sender_id: user.id,
          ...fields,
        }),
        chatInfo.id,
      );

      if (error) throw error;

      // The server accepted it: show "sent" NOW. Before, the indicator only changed when the realtime echo of
      // our own message came back and was downloaded + unlocked again (about 3 s, sometimes more; #40).
      // The echo still arrives later and refreshes the row (server time, profile) as before.
      setMessages(prev => prev.map(m => (m.id === tempId && m.delivery_status === 'sending' ? { ...m, delivery_status: 'sent' } : m)));
      await localDB.messages.update(tempId, { delivery_status: 'sent', media_url: finalMediaUrl });
      // Flattened to match what LocalChat / ChatList actually reads — the previous
      // version wrote a nested `otherUser` object here instead, which silently
      // wiped out avatar_url/other_user_* on this chat's cached list entry
      // every time a message was sent.
      // Store the raw content + type/id; the chat-list preview turns the type
      // into a label (📷 Photo / GIF / 🎤 Voice message / …) via
      // formatMessagePreview, so no need to bake a "Media" string here.
      await localDB.chats.update(chatInfo.id, {
        last_message_content: docToUpload ? docToUpload.name : (messageContent || null),
        last_message_time: new Date().toISOString(),
        last_message_type: messageType,
        last_message_is_deleted: false,
        last_message_id: tempId,
      });

      if (!isLocation) {
        setAudioBlob(null);
        setRecordedAudioUrl(null);
        setRecordingDuration(0);
      }
    } catch (error) {
      // Unactivated Sweet ID account over its daily limit: the database said
      // no, so retrying would never work. Take the message back and explain.
      if (String((error as { message?: string })?.message ?? '').includes('SWEET_LIMIT_MESSAGES')) {
        setMessages(prev => prev.filter(m => m.id !== tempId));
        await localDB.messages.delete(tempId);
        showError('Accounts that aren’t activated can send 10 messages a day. Activate your account to send more.');
        return;
      }
      if (String((error as { message?: string })?.message ?? '').includes('SWEET_LIMIT_LENGTH')) {
        setMessages(prev => prev.filter(m => m.id !== tempId));
        await localDB.messages.delete(tempId);
        showError('Accounts that aren’t activated can send up to 50 characters per message.');
        return;
      }
      if (error instanceof MediaTooBigError) {
        setMessages(prev => prev.filter(m => m.id !== tempId));
        await localDB.messages.delete(tempId);
        showError(error.message);
        return;
      }
      if (String((error as { message?: string })?.message ?? '').includes('SWEET_NO_MEDIA')) {
        setMessages(prev => prev.filter(m => m.id !== tempId));
        await localDB.messages.delete(tempId);
        showError(NO_MEDIA_TEXT);
        return;
      }
      if (error instanceof E2eError && error.code === 'member_not_ready') {
        setMessages(prev => prev.filter(m => m.id !== tempId));
        await localDB.messages.delete(tempId);
        showError('This person hasn’t activated their account yet. You can message them once they do.');
        return;
      }
      // Whether this failed because the connection just dropped mid-send, or
      // for a real reason, queue it — the outbox will keep retrying
      // automatically, and the user can also tap it to retry manually.
      await queueForLater(error);
    }
  }, [newMessage, selectedFile, audioBlob, selectedVideo, selectedDoc, user, chatInfo, videoPreview, recordedAudioUrl, imagePreview, editingMessage, replyingTo, showError, e2eState]);

   useEffect(() => {
  // Ensure subscription definitions stay completely unconditional
    if (!chatInfo?.id) return;

    loadMessages();
    loadOthersRead(chatInfo.id);
    const messageUnsubscribe = subscribeToMessages();
    const typingUnsubscribe = subscribeToTyping();
    const reactionsUnsubscribe = subscribeToReactions();
    const receiptsUnsubscribe = subscribeToReceipts();
    const leavingChatId = chatInfo.id;
    const me = user?.id;

    // Merge messages the app-wide sync writes to localDB into this open chat —
    // covers messages that arrived just BEFORE the chat was opened (which the
    // chat's own realtime subscription can't replay), with no network refetch.
    const storeUnsubscribe = onMessageStored(chatInfo.id, (msg: any) => {
      if (loadHiddenMessageIds().has(msg.id)) return;
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === msg.id);
        if (idx !== -1) {
          // Existing message → merge changed fields (keep the cached profiles
          // join if the incoming update payload doesn't carry it).
          const next = [...prev];
          next[idx] = { ...next[idx], ...msg, profiles: msg.profiles ?? next[idx].profiles };
          return next;
        }
        // New message → append (it's the newest).
        return [...prev, msg as MessageType];
      });
    });

    return () => {
      if (messageUnsubscribe) messageUnsubscribe();
      if (typingUnsubscribe) typingUnsubscribe();
      if (reactionsUnsubscribe) reactionsUnsubscribe();
      if (receiptsUnsubscribe) receiptsUnsubscribe();
      storeUnsubscribe();
      // Leaving the chat: send my read marker now, not after the 3 s wait.
      if (me) flushReceiptNow(me, leavingChatId);
    };
  }, [chatInfo?.id, chatInfo?.otherUser?.id]);

  // Reconnect catch-up for the OPEN chat. Supabase realtime does NOT replay
  // messages missed during a disconnect, so when the connection returns we
  // reconcile the recent window — picking up messages sent, edited, or deleted
  // while we were offline — merged into the current list (older paginated
  // messages and unsent optimistic ones preserved) without disturbing scroll.
  useEffect(() => {
    if (!chatInfo?.id) return;
    const chatId = chatInfo.id;

    const reconcile = async () => {
      if (!navigator.onLine) return;
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*, profiles(display_name, avatar_url, username)')
          .eq('chat_id', chatId)
          .order('created_at', { ascending: false })
          .limit(MESSAGE_PAGE_SIZE);
        if (error || !data) return;

        const hidden = loadHiddenMessageIds();
        const opened = (await decryptMessages(user!.id, data as any)) as unknown as MessageType[];
        const recent = ([...opened].reverse()).filter((m) => !hidden.has(m.id));
        if (recent.length === 0) return;

        await localDB.messages.bulkPut(recent);
        setMessages((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]));
          for (const m of recent) map.set(m.id, { ...map.get(m.id), ...m });
          return Array.from(map.values()).sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
        });
        loadAllReactions(recent);
        markMessagesAsRead(recent);
        loadOthersRead(chatId);
      } catch (err) {
        console.error('Reconnect reconcile failed:', err);
      }
    };

    window.addEventListener('online', reconcile);
    return () => window.removeEventListener('online', reconcile);
  }, [chatInfo?.id, loadAllReactions]);

  // Live-update message bubbles when the offline outbox resolves one of
  // this chat's queued sends (e.g. connection comes back while this
  // ChatWindow happens to be open).
  useEffect(() => {
    if (!chatInfo?.id) return;

    const unsubscribe = subscribeToSyncEvents(chatInfo.id, (result) => {
      setMessages(prev => prev.map(m => {
        if (m.id !== result.id) return m;
        if (result.status === 'sent') {
          return { ...m, delivery_status: 'sent', media_url: result.media_url };
        }
        if (result.status === 'failed' && result.permanent) {
          return { ...m, delivery_status: 'failed' };
        }
        return m; // transient failure — outbox will keep retrying automatically
      }));
    });

    return unsubscribe;
  }, [chatInfo?.id]);

  const handleRetryMessage = useCallback(async (messageId: string) => {
    // Optimistically show it as sending again while we retry.
    setMessages(prev => prev.map(m => (m.id === messageId ? { ...m, delivery_status: 'sending' } : m)));

    const result = await retryPendingMessage(messageId);

    setMessages(prev => prev.map(m => {
      if (m.id !== messageId) return m;
      if (result.status === 'sent') return { ...m, delivery_status: 'sent', media_url: result.media_url };
      // Not permanent yet (e.g. still offline) — fall back to 'pending' rather
      // than 'failed', so it's clear this will keep auto-retrying.
      return { ...m, delivery_status: result.permanent ? 'failed' : 'pending' };
    }));
  }, []);

  // Stable delete handler — child passes its own id instead of inline arrow
  // Soft delete: Message.handleDelete already writes is_deleted=true to both
  // Supabase and the local cache. This handler's only job is to reflect that
  // in THIS window's in-memory state immediately, so the deleting user sees
  // the "This message was deleted" tombstone without waiting on the realtime
  // round trip. The other person gets it via the UPDATE subscription above
  // (UPDATE events carry the full new row, is_deleted included) — which is
  // exactly what the old hard DELETE couldn't do, since there's no DELETE
  // listener and delete events don't propagate here.
  const handleDeleteMessage = useCallback((messageId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, is_deleted: true } : m))
    );
  }, []);

  // "Delete for me" — remove the bubble on this device only. Nothing is
  // written to Supabase, so the other person keeps seeing the message
  // untouched. Persisted to the local hidden list so it doesn't come back on
  // the next load, and dropped from the local cache too.
  const handleHideMessage = useCallback(async (messageId: string) => {
    hideMessageLocally(messageId);
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
    try {
      await localDB.messages.delete(messageId);
    } catch (err) {
      console.warn('Failed to drop hidden message from local cache:', err);
    }

    // If the hidden message was this chat's last one, the chat-list preview
    // would otherwise keep showing it. Recompute the cached preview from the
    // remaining visible messages (falling back to the previous one) and poke
    // the list to refresh.
    if (chatInfo?.id) {
      try {
        const hidden = loadHiddenMessageIds();
        const local = await localDB.messages.where('chat_id').equals(chatInfo.id).sortBy('created_at');
        const visible = local.filter((m) => !hidden.has(m.id));
        const newLast = visible[visible.length - 1];
        await localDB.chats.update(chatInfo.id, {
          last_message_content: newLast?.content ?? null,
          last_message_time: newLast?.created_at,
          last_message_type: newLast?.type ?? null,
          last_message_is_deleted: newLast?.is_deleted ?? false,
          last_message_id: newLast?.id,
        });
      } catch (err) {
        console.warn('Failed to recompute chat preview after hide:', err);
      }
    }
    requestChatListRefresh();
  }, [chatInfo?.id]);

  // Enter edit mode: load the message's text into the composer and open the
  // keyboard. The actual save happens in handleSendMessage (the edit branch),
  // so editing reuses the exact same composer + SweetKeyboard as sending.
  const handleEditMessage = useCallback((messageId: string, content: string) => {
    setEditingMessage({ id: messageId });
    setNewMessage(content);
    setShowSweetKeyboard(true);
  }, []);

  const cancelEditing = useCallback(() => {
    setEditingMessage(null);
    setNewMessage('');
  }, []);

  // Reply: remember which message we're replying to and open the composer.
  // Editing and replying are mutually exclusive, so starting a reply cancels
  // any in-progress edit.
  const handleReply = useCallback((message: MessageType) => {
    setEditingMessage(null);
    setReplyingTo(message);
    setShowSweetKeyboard(true);
  }, []);

  // Opens the shared gallery viewer scoped to every image/gif in this chat
  // (in message order), starting at whichever one was tapped — same
  // prev/next browsing as the profile photo viewer.
  const handleViewMedia = useCallback((messageId: string) => {
    const mediaMessages = messages.filter((m) => m.type === 'image' && m.media_url);
    const index = mediaMessages.findIndex((m) => m.id === messageId);
    if (index === -1) return;
    setMediaViewer({
      urls: mediaMessages.map((m) => m.media_url as string),
      index,
      // Only real photos can be keepsakes — GIFs are hosted elsewhere.
      photoUrls: new Set(mediaMessages.filter((m) => m.type === 'image').map((m) => m.media_url as string)),
    });
  }, [messages]);

  // Throttled typing broadcast — fires at most once per 2500ms
  const handleTyping = useCallback(async () => {
    if (!user || !chatInfo?.id) return;
    // Get the keys ready while the user types, so the first send after a pause isn't slow (#40). Read-only, cheap.
    void warmUpSending(user.id, chatInfo.id);
    const now = Date.now();
    if (now - lastTypingBroadcast.current < 2500) return;
    lastTypingBroadcast.current = now;
    await supabase.channel(`typing:${chatInfo.id}`).send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: user.id },
    });
  }, [user, chatInfo?.id]);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  // Fetch the page of 60 messages immediately older than the ones currently
  // loaded, and prepend them. Local cache first (instant/offline), then the
  // server fills any gap. Returns whether anything new was added.
  const loadOlderMessages = useCallback(async (): Promise<boolean> => {
    if (!chatInfo?.id || loadingOlderRef.current || !hasMoreOlderRef.current) return false;
    const current = messagesRef.current;
    const oldest = current[0];
    if (!oldest) return false;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const hidden = loadHiddenMessageIds();
    const existingIds = new Set(current.map((m) => m.id));

    try {
      // Local cache: the 60 messages just before the current oldest.
      const local = await localDB.messages.where('chat_id').equals(chatInfo.id).sortBy('created_at');
      const olderLocal = local.filter((m) => new Date(m.created_at) < new Date(oldest.created_at));
      let olderPage = olderLocal.slice(-MESSAGE_PAGE_SIZE);

      // Server is authoritative — fetch the same window and prefer it when online.
      let reachedStart = false;
      if (navigator.onLine) {
        const { data, error } = await supabase
          .from('messages')
          .select('*, profiles(display_name, avatar_url, username)')
          .eq('chat_id', chatInfo.id)
          .lt('created_at', oldest.created_at)
          .order('created_at', { ascending: false })
          .limit(MESSAGE_PAGE_SIZE);
        if (!error && data) {
          olderPage = [...((await decryptMessages(user!.id, data as any)) as unknown as MessageType[])].reverse();
          await localDB.messages.bulkPut(olderPage);
          reachedStart = data.length < MESSAGE_PAGE_SIZE;
        }
      } else {
        reachedStart = olderLocal.length <= MESSAGE_PAGE_SIZE;
      }

      const fresh = olderPage.filter((m) => !existingIds.has(m.id) && !hidden.has(m.id));
      if (fresh.length === 0) {
        hasMoreOlderRef.current = false;
        return false;
      }

      // Anchor the viewport so prepending doesn't jump the scroll position.
      const container = messagesContainerRef.current;
      prevScrollHeightRef.current = container ? container.scrollHeight : 0;
      justPrependedRef.current = true;

      setMessages((prev) => [...fresh, ...prev]);
      loadAllReactions(fresh);

      if (reachedStart) {
        hasMoreOlderRef.current = false;
      }
      return true;
    } catch (err) {
      console.error('Failed to load older messages:', err);
      return false;
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [chatInfo?.id, loadAllReactions]);

  const handleMessagesScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    // Ignore our own programmatic scrolls (pin/center) — only react to the user.
    if (isAutoScrollingRef.current) return;
    const el = e.currentTarget;
    // A real user scroll releases the unread anchor (they've taken over).
    openUnreadAnchorRef.current = null;
    // Track "am I at the bottom?" so late content-growth (image loads) and new
    // messages only auto-scroll when the user actually wants to follow along.
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 100;

    if (el.scrollTop < 120 && hasMoreOlderRef.current && !loadingOlderRef.current) {
      loadOlderMessages();
    }
  }, [loadOlderMessages]);

  // Scroll to a specific message, briefly highlighting it. If it isn't loaded
  // yet (older than the current window), keep pulling older pages until it
  // shows up, then scroll.
  const jumpToMessage = useCallback(async (messageId: string) => {
    const scrollTo = () => {
      const el = document.getElementById(`msg-${messageId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedMessageId(messageId);
        setTimeout(() => setHighlightedMessageId((cur) => (cur === messageId ? null : cur)), 2000);
      }
    };

    if (messagesRef.current.some((m) => m.id === messageId)) {
      scrollTo();
      return;
    }

    // Not loaded — page backwards until we find it (or run out).
    let guard = 0;
    while (guard++ < 30 && hasMoreOlderRef.current && !messagesRef.current.some((m) => m.id === messageId)) {
      const added = await loadOlderMessages();
      if (!added) break;
    }
    // Let the prepended rows paint before scrolling to one of them.
    setTimeout(scrollTo, 50);
  }, [loadOlderMessages]);

  // Resolve the parent of any reply whose parent isn't in the loaded window,
  // so the quote still renders. Local cache first, then the server.
  useEffect(() => {
    const loadedIds = new Set(messages.map((m) => m.id));
    const missing = Array.from(
      new Set(
        messages
          .map((m) => m.reply_to_id)
          .filter((rid): rid is string => !!rid && !loadedIds.has(rid) && !replyParents[rid])
      )
    );
    if (missing.length === 0) return;

    let cancelled = false;
    (async () => {
      const resolved: Record<string, MessageType> = {};

      const cached = await localDB.messages.bulkGet(missing);
      cached.forEach((m) => { if (m) resolved[m.id] = m as MessageType; });

      const stillMissing = missing.filter((id) => !resolved[id]);
      if (stillMissing.length > 0 && navigator.onLine) {
        const { data } = await supabase
          .from('messages')
          .select('*, profiles(display_name, avatar_url, username)')
          .in('id', stillMissing);
        const opened = data ? ((await decryptMessages(user!.id, data as any)) as unknown as MessageType[]) : [];
        opened.forEach((m) => { resolved[m.id] = m; });
      }

      if (!cancelled && Object.keys(resolved).length > 0) {
        setReplyParents((prev) => ({ ...prev, ...resolved }));
      }
    })();

    return () => { cancelled = true; };
  }, [messages, replyParents]);

  // This chat's theme for me: my "Just me" theme, else the chat's shared
  // "Both of us" theme, else my app theme. Its colours are put on the
  // chat's root element, so every th-* class inside uses them. `theme` (the
  // closest light/dark/sweet) is for children not on theme tokens yet.
  const chatTheme = useChatTheme(chatInfo?.id);
  const theme = chatTheme.legacy;
  const [showThemeSheet, setShowThemeSheet] = useState(false);
  const { tokens: appTokens } = useTheme();
  const isMobile = useIsMobile();
  const showHearts = chatShowsHearts(useAppIsSweet(), chatTheme);

  // Panels opened from this chat: on a phone the chat fills the screen, so
  // they take the chat's theme; on desktop the chat is only the right pane,
  // so they keep the app theme. See theme/panelTheme.tsx.
  const appVars = useMemo(
    () => ({ ...tokensToVars(appTokens), colorScheme: isDarkColor(appTokens.bg) ? 'dark' : 'light' }) as React.CSSProperties,
    [appTokens],
  );
  const panelStyle = isMobile ? chatTheme.style : chatTheme.style ? appVars : undefined;

  // On a phone, a chat with its own theme also owns the status bar colour
  // and native controls (keyboard, scrollbars, audio player). Put the app's
  // back when leaving the chat.
  useEffect(() => {
    if (!isMobile || !chatTheme.style) return;
    applyPageChrome(chatTheme.tokens);
    return () => applyPageChrome(appTokens);
  }, [isMobile, chatTheme.style, chatTheme.tokens, appTokens]);

  const handleMicClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isRecording && unactivatedRef.current) { showError(NO_MEDIA_TEXT); return; }
    if (isRecording) stopRecording(); else startRecording();
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder.current = new MediaRecorder(stream);
      audioChunks.current = [];

      setRecordingDuration(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => setRecordingDuration(p => p + 1), 1000);

      mediaRecorder.current.ondataavailable = (e) => audioChunks.current.push(e.data);
      mediaRecorder.current.onstop = () => {
        const blob = new Blob(audioChunks.current, { type: 'audio/wav' });
        setAudioBlob(blob);
        setRecordedAudioUrl(URL.createObjectURL(blob));
      };

      mediaRecorder.current.start();
      setIsRecording(true);
    } catch (err) {
      console.error("Mic Error:", err);
      showError("Microphone access denied. Please allow microphone access from settings!");
    }
  };

  const stopRecording = () => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    if (mediaRecorder.current && mediaRecorder.current.state !== 'inactive') {
      const stream = mediaRecorder.current.stream;
      mediaRecorder.current.stop();
      stream.getTracks().forEach(track => { track.stop(); track.enabled = false; });
    }
    setIsRecording(false);
  };

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Phase 4 A1: a real "location" message (geo URI inside the lock), never a maps link.
  const handleConfirmLocation = (point: GeoPoint) => {
    setShowLocationPicker(false);
    void handleSendMessage({ preventDefault() {} } as React.FormEvent, undefined, formatGeo(point));
  };

  const shareLocation = () => setShowLocationPicker(true);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (unactivatedRef.current) { showError(NO_MEDIA_TEXT); event.target.value = ''; return; }
    if (file.size > LOCKED_MEDIA_MAX_REAL_BYTES) { showError(new MediaTooBigError().message); event.target.value = ''; return; }
    setSelectedDoc(file);
    event.target.value = '';
  };

  // Stable keyboard input handler
  const handleKeyboardInput = useCallback((input: any) => {
    if (typeof input === 'string' && input.startsWith('REPLACE_WORD:')) {
      const suggestedWord = input.split(':')[1];
      setNewMessage((prev) => {
        const words = prev.endsWith(' ') ? prev.split(' ') : prev.trim().split(' ');
        words.pop();
        return [...words, suggestedWord].join(' ') + ' ';
      });
      return;
    }
    if ((input === 'LOCATION_START' || input === 'VIDEO_START' || input instanceof Blob || input instanceof File) && unactivatedRef.current) {
      showError(NO_MEDIA_TEXT);
      return;
    }
    if (input === 'LOCATION_START') { shareLocation(); return; }
    if (input === 'VIDEO_START') { setIsRecordingVideoNote(true); return; }
    if (input instanceof Blob || input instanceof File) {
      if (input.type.includes('video')) {
        if (input.size > LOCKED_MEDIA_MAX_REAL_BYTES) { showError(new MediaTooBigError().message); return; }
        rememberVideo(input);
        setSelectedVideo(input);
        setVideoPreview(URL.createObjectURL(input));
      } else {
        void pickImage(input instanceof File ? input : new File([input], 'photo', { type: input.type }));
      }
      return;
    }
    setNewMessage(prev => prev + input);
    handleTyping();
  }, [handleTyping, showError]);

  const handleKeyboardDelete = useCallback(() => {
    setNewMessage(prev => prev.slice(0, -1));
  }, []);

  const handleKeyboardSend = useCallback(() => {
    handleSendMessage(new Event('submit') as any);
  }, [handleSendMessage]);

  // The virtual keyboard writes into newMessage via pure state updates, never
  // real keystroke events — so the textarea's native caret has nothing to
  // track from and stops rendering/blinking. Re-focusing and explicitly
  // placing the selection at the end after every change keeps it genuinely
  // synced and visible, the same way it would after a real keypress.
  useEffect(() => {
    if (showSweetKeyboard && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(newMessage.length, newMessage.length);
    }
  }, [newMessage, showSweetKeyboard]);

  // Single source of truth for the textarea's height, driven off the actual
  // message content rather than duplicated in every place that can change it
  // (typing, virtual keyboard input/delete, clearing). Runs after React has
  // committed the new value to the DOM, so scrollHeight is always accurate —
  // unlike measuring it synchronously right after a setState call, which
  // would still see the pre-update value.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const fullHeight = el.scrollHeight;
    el.style.height = `${Math.min(fullHeight, TEXTAREA_MAX_HEIGHT)}px`;
    setIsTextareaOverflowing(fullHeight > TEXTAREA_MAX_HEIGHT);
  }, [newMessage]);

  if (loading || !chatInfo || vaultChecking) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="w-8 h-8 border-3 border-th-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (vaultLocked && user) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center text-th-ink-soft">
        <Lock className="w-12 h-12 text-th-primary stroke-[1.5]" />
        <p className="font-medium text-sm">This chat is locked</p>
        <button
          onClick={() => setShowVaultGate(true)}
          className="px-5 py-2 rounded-xl bg-th-primary text-th-on-primary text-sm font-bold hover:opacity-90 transition-colors"
        >
          Unlock
        </button>
        {onBack && (
          <button onClick={onBack} className="text-xs font-medium hover:underline">
            Go back
          </button>
        )}
        {showVaultGate && (
          <VaultGate
            theme={theme}
            userId={user.id}
            onUnlock={() => setVaultLock((prev) => (prev ? { ...prev, unlocked: true } : prev))}
            onCancel={() => {
              setShowVaultGate(false);
              onBack?.();
            }}
          />
        )}
      </div>
    );
  }

  return (
    <PanelThemeScope style={panelStyle}>
    {/* data-hearts: lets bubbles turn on their glass blur only when hearts float behind them. */}
    <div className="group/chat flex-1 flex flex-col h-full overflow-hidden bg-th-wallpaper text-th-ink" style={chatTheme.style} data-hearts={showHearts ? 'true' : undefined}>

      {showLocationPicker && (
        // `contents`: no box of its own, it only carries the panel colours.
        <div className="contents" style={panelStyle}>
        <Suspense fallback={
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60">
            <div className="w-8 h-8 border-3 border-th-primary border-t-transparent rounded-full animate-spin" />
          </div>
        }>
          <LocationPicker
            onCancel={() => setShowLocationPicker(false)}
            onSelect={handleConfirmLocation}
          />
        </Suspense>
        </div>
      )}

      {viewLocation && (
        <div className="contents" style={panelStyle}>
          <Suspense fallback={
            <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60">
              <div className="w-8 h-8 border-3 border-th-primary border-t-transparent rounded-full animate-spin" />
            </div>
          }>
            <LocationViewer point={viewLocation.point} title={viewLocation.title} onClose={() => setViewLocation(null)} />
          </Suspense>
        </div>
      )}

      {isRecordingVideoNote && (
        <div style={panelStyle} className="fixed inset-0 z-[9999] bg-black/95 backdrop-blur-md flex flex-col items-center justify-center animate-in fade-in duration-300">
          <div className="relative flex flex-col items-center justify-center w-full max-w-lg">
            <div className="relative w-80 h-80 md:w-[500px] md:h-[500px] flex items-center justify-center overflow-hidden">
              <video
                id="full-screen-video"
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover"
                style={{
                  clipPath: 'path("M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z")',
                  transform: 'scale(20)',
                }}
              />
              <div
                className="absolute inset-0 pointer-events-none bg-gradient-to-t from-th-primary/20 to-transparent"
                style={{
                  clipPath: 'path("M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z")',
                  transform: 'scale(20.2)',
                }}
              />
            </div>
            <div className="mt-12 flex items-center gap-10">
              <button
                type="button"
                onClick={() => setIsRecordingVideoNote(false)}
                className="p-4 bg-white/10 hover:bg-white/20 rounded-full text-white border border-white/20"
              >
                <X className="w-8 h-8" />
              </button>
              <button
                type="button"
                className="p-8 bg-th-primary hover:opacity-90 rounded-full text-th-on-primary shadow-[0_0_30px_rgb(var(--th-primary)/0.5)] animate-pulse"
                onClick={() => {
                  if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                    mediaRecorderRef.current.stop();
                  }
                  setIsRecordingVideoNote(false);
                }}
              >
                <Check className="w-10 h-10" />
              </button>
            </div>
            <p className="text-th-primary font-bold mt-8 tracking-widest text-xs uppercase">
              Recording your heart...
            </p>
          </div>
        </div>
      )}

      <div className="px-4 md:px-6 py-3 md:py-4 border-b border-th-border bg-gradient-to-r from-th-chat-header to-th-chat-header-to shadow-sm z-10" style={{ color: chatTheme.headerInk }}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 md:gap-3">
            <button
              onClick={onBack}
              aria-label="Back"
              className="md:hidden p-2 -ml-2 hdr-hover rounded-full transition-colors active:scale-90"
            >
              <ArrowLeft className="w-6 h-6" />
            </button>

            {isSelfChatId(chatInfo.id) ? (
              <div className="flex items-center gap-2 md:gap-3 min-w-0">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center border-2 border-white/50">
                  <Bookmark className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base md:text-lg font-bold truncate">{SELF_CHAT_NAME}</h2>
                  <p className="text-[10px] opacity-80 uppercase tracking-widest font-bold mt-0.5">Notes to self</p>
                </div>
              </div>
            ) : isOfficialChatId(chatInfo.id) ? (
              <div className="flex items-center gap-2 md:gap-3 min-w-0">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center border-2 border-white/50 text-xl">🍬</div>
                <div className="min-w-0">
                  <h2 className="text-base md:text-lg font-bold truncate flex items-center gap-1">
                    Sweet <BadgeCheck className="w-4 h-4" aria-label="Official" />
                  </h2>
                  <p className="text-[10px] opacity-80 uppercase tracking-widest font-bold mt-0.5">Official · security messages</p>
                </div>
              </div>
            ) : chatInfo.type === 'direct' && chatInfo.otherUser ? (
              <button
                onClick={() => setShowProfileView(true)}
                className="flex items-center gap-2 md:gap-3 min-w-0 text-left rounded-xl hdr-hover-soft transition-colors px-1 -mx-1 py-1"
              >
                <div className="relative">
                  {chatInfo.otherUser.avatar_url ? (
                    <img
                      src={chatInfo.otherUser.avatar_url}
                      alt={chatInfo.otherUser.display_name}
                      className="w-10 h-10 md:w-12 md:h-12 rounded-full object-cover border-2 border-white/50"
                    />
                  ) : (
                    <div className="w-10 h-10 md:w-12 md:h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center font-medium border-2 border-white/50">
                      {chatInfo.otherUser.display_name[0]}
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="text-base md:text-lg font-bold truncate max-w-[150px] md:max-w-none flex items-center gap-1">
                    <span className="truncate">{chatInfo.otherUser.display_name}</span>
                    {security?.checked && (
                      <ShieldCheck className="w-4 h-4 flex-shrink-0" aria-label="Candy Check done" />
                    )}
                  </h2>
                  <p className="text-[10px] opacity-80 font-bold uppercase tracking-widest mt-0.5">
                    {isUserOnline(chatInfo.otherUser.id) ? (
                      <span className="flex items-center gap-1 normal-case font-bold">
                        <span className="w-1.5 h-1.5 bg-th-online rounded-full animate-pulse ring-1 ring-white/60" />
                        online
                      </span>
                    ) : (
                      <LastSeenText lastSeen={chatInfo.otherUser.last_seen} />
                    )}
                  </p>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center border-2 border-white/60">
                  👥
                </div>
                <div>
                  <h2 className="text-base md:text-lg font-bold">{chatInfo.name}</h2>
                  <p className="text-[10px] opacity-80 uppercase tracking-widest font-bold">Group chat</p>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 md:gap-2">
            {/* No calls with your own notes or the official Sweet account. */}
            {/* Also none while either side isn't activated (owner's rule). */}
            {!isSelfChatId(chatInfo.id) && !isOfficialChatId(chatInfo.id) && e2eState?.kind !== 'me_unactivated' && e2eState?.kind !== 'waiting' && (
              <>
                <button
                  onClick={() => handleInitiateCall('audio')}
                  className="flex p-2 hdr-hover backdrop-blur-sm rounded-full transition-colors">
                  <Phone className="w-5 h-5" />
                </button>
                <button
                  onClick={() => handleInitiateCall('video')}
                  className="flex p-2 hdr-hover backdrop-blur-sm rounded-full transition-colors">
                  <Video className="w-5 h-5" />
                </button>
              </>
            )}
            <ChatMenu
              chatId={chatInfo.id}
              onClose={() => { }}
              theme={theme}
              onViewProfile={chatInfo.otherUser && !isOfficialChatId(chatInfo.id) ? () => setShowProfileView(true) : undefined}
              onOpenTheme={() => setShowThemeSheet(true)}
              encryption={
                isOfficialChatId(chatInfo.id) ? undefined
                : e2eState === null ? 'checking'
                : e2eState.kind === 'ready' ? 'ready'
                : e2eState.kind === 'waiting' ? 'waiting'
                : e2eState.kind === 'me_unactivated' ? 'unactivated'
                : undefined
              }
              otherName={chatInfo.otherUser?.display_name}
              onCandyCheck={security ? () => setSecuritySheet('candy') : undefined}
            />
          </div>
        </div>
      </div>

      {/* Offline badge floats just under the header (zero-height row, so the
          message list doesn't shift). The header has no room for it on a
          phone, and its name/status area is already the profile button.
          Left-aligned to stay clear of the centered "loading older" spinner. */}
      <div className="relative h-0 z-20">
        <div className="absolute top-2 left-4">
          <OfflineBadge theme={theme} mobileOnly surface="dark" />
        </div>
      </div>

      {/* Key-change warning (3e-b): its own bar right below the header, in
          the chat until the new keys are accepted or checked. */}
      {security?.changed && (
        <KeyChangeBar
          name={chatInfo.otherUser?.display_name || 'This person'}
          onExplain={() => setSecuritySheet('explain')}
          onCheck={() => setSecuritySheet('candy')}
          onAccept={() => setSecuritySheet('accept')}
        />
      )}

      {/* Messages + the hearts behind them. The hearts layer lives in this
          wrapper, not in the scrolling list, so they don't scroll with the
          messages, and the header and message box above/below cover them. */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      {showHearts && <FloatingHearts />}
      <div
        ref={messagesContainerRef}
        onScroll={handleMessagesScroll}
        // Every avatar/image/gif that finishes loading grows the content; while
        // we're meant to be pinned to the bottom, re-pin so that growth doesn't
        // strand the view up top. (load doesn't bubble, so we capture it.)
        onLoadCapture={() => {
          if (justPrependedRef.current) return;
          // While anchoring an unread divider on open, keep it centered as
          // images load; otherwise keep pinned to the bottom if sticking.
          if (openUnreadAnchorRef.current) centerOnUnread();
          else if (stickToBottomRef.current) pinToBottom();
        }}
        onClick={() => setShowSweetKeyboard(false)}
        // Transparent: the chat root paints the wallpaper, and the hearts
        // (positioned earlier in this wrapper) show through behind messages.
        className={`relative flex-1 overflow-y-auto p-4 md:p-6 space-y-4 transition-colors duration-300 overscroll-behavior-y-contain`}
      >
        {/* Absolute so it never changes scrollHeight — otherwise showing/hiding
            it would shift the anchored scroll position when a page loads. */}
        {loadingOlder && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 bg-th-card/80 rounded-full p-1.5 shadow-sm">
            <div className="w-5 h-5 border-2 border-th-primary border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {/* 🔒 line (3e-a): encrypted chats only. The official chat and
            unactivated / waiting chats have their own notes below. */}
        {e2eState?.kind === 'ready' && !isOfficialChatId(chatInfo.id) && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setShowE2eInfo(true); }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-th-card/80 border border-th-border text-[11px] text-th-ink-soft hover:text-th-ink transition-colors text-center"
            >
              <Lock className="w-3 h-3 flex-shrink-0" />
              <span>
                {isSelfChatId(chatInfo.id)
                  ? 'Only you can read your Saved Messages. Tap to learn more.'
                  : 'Messages are end-to-end encrypted. Tap to learn more.'}
              </span>
            </button>
          </div>
        )}

        <MessageList
          messages={messages}
          replyParents={replyParents}
          messageReactions={messageReactions}
          highlightedMessageId={highlightedMessageId}
          unreadDividerId={unreadDividerId}
          othersRead={othersReadShown}
          userId={user?.id}
          chatId={chatInfo.id}
          hasSharedTheme={!!chatTheme.shared}
          theme={theme}
          onDelete={handleDeleteMessage}
          onHide={handleHideMessage}
          onEdit={handleEditMessage}
          onReply={handleReply}
          onJumpToReplied={jumpToMessage}
          onViewMedia={handleViewMedia}
          onViewLocation={handleViewLocation}
          onRetry={handleRetryMessage}
        />

        {isOtherTyping && (
          <div className={`flex items-center gap-2 p-2 ml-4 mb-2 animate-in fade-in slide-in-from-left-2 duration-300 ${
            'text-th-ink-soft'
          }`}>
            <div className="flex gap-1">
              <span className="perf-keep w-1.5 h-1.5 bg-current opacity-40 rounded-full animate-bounce" />
              <span className="perf-keep w-1.5 h-1.5 bg-current opacity-60 rounded-full animate-bounce [animation-delay:0.2s]" />
              <span className="perf-keep w-1.5 h-1.5 bg-current opacity-100 rounded-full animate-bounce [animation-delay:0.4s]" />
            </div>
            <span className="text-xs italic font-semibold">{chatInfo.otherUser?.display_name} is typing...</span>
          </div>
        )}
        <div ref={messagesEndRef} className="h-2" />
      </div>
      </div>

      <div className="p-3 md:p-4 border-t transition-colors duration-300 bg-th-panel border-th-border">
        {selectedDoc && (
          <div className="p-2 mb-2 bg-th-card/70 backdrop-blur-md rounded-2xl flex items-center gap-3 border border-th-border animate-in fade-in slide-in-from-bottom-2">
            <div className="p-3 bg-th-primary rounded-xl text-th-on-primary">
              <FileText className="w-5 h-5" />
            </div>
            <div className="flex-1 overflow-hidden">
              <p className="text-[11px] font-bold text-th-ink truncate">{selectedDoc.name}</p>
              <p className="text-[9px] text-th-ink-soft">{(selectedDoc.size / 1024).toFixed(1)} KB • Ready to send</p>
            </div>
            <button onClick={() => setSelectedDoc(null)} aria-label="Remove document"
              className="p-1 hover:bg-th-card-hover rounded-full text-th-ink-soft">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}


        {imagePreview && (
          <div className="relative inline-block mb-3 animate-in zoom-in-95 duration-200">
            <div className="relative rounded-2xl overflow-hidden border-2 border-th-primary shadow-lg">
              <img src={imagePreview} alt="Preview" className="max-h-32 w-auto object-cover" />
              <button
                onClick={() => { setImagePreview(null); setSelectedFile(null); }}
                className="absolute top-1 right-1 p-1 bg-black/50 hover:bg-black/70 rounded-full text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {videoPreview && (
          <div className="relative inline-block mb-3 animate-in zoom-in-95 group">
            <div className="relative rounded-2xl overflow-hidden border-2 border-th-primary shadow-lg w-32 h-32 bg-black">
              <video src={videoPreview} className="w-full h-full object-cover" autoPlay loop muted />
              <button
                type="button"
                onClick={() => { setVideoPreview(null); setSelectedVideo(null); }}
                className="absolute top-1 right-1 p-1 bg-black/60 rounded-full text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {editingMessage && (
          <div className="flex items-center gap-2 mb-2 px-3 py-2 rounded-2xl bg-th-secondary border border-th-border animate-in fade-in slide-in-from-bottom-2">
            <Pencil className="w-4 h-4 text-th-link flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-black text-th-link uppercase tracking-widest">Editing message</p>
              <p className="text-[11px] text-th-ink-soft truncate">Make your changes and send</p>
            </div>
            <button
              type="button"
              onClick={cancelEditing}
              className="p-1.5 rounded-full text-th-ink-soft hover:bg-th-card-hover hover:text-th-ink transition-colors flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {replyingTo && !editingMessage && (
          <div className="flex items-center gap-2 mb-2 px-3 py-2 rounded-2xl bg-th-secondary border-l-4 border border-th-border border-l-th-primary animate-in fade-in slide-in-from-bottom-2">
            <Reply className="w-4 h-4 text-th-link flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-black text-th-link uppercase tracking-widest truncate">
                Replying to {replyingTo.sender_id === user?.id ? 'yourself' : (replyingTo.profiles?.display_name || 'them')}
              </p>
              <p className="text-[11px] text-th-ink-soft truncate">
                {formatMessagePreview({ content: replyingTo.content, type: replyingTo.type, is_deleted: replyingTo.is_deleted })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReplyingTo(null)}
              className="p-1.5 rounded-full text-th-ink-soft hover:bg-th-card-hover hover:text-th-ink transition-colors flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {isOfficialChatId(chatId) ? (
          <p className="max-w-6xl mx-auto text-center text-xs text-th-ink-soft py-3">
            🔒 Only Sweet sends messages here. They’re about your account’s security.
          </p>
        ) : e2eState?.kind === 'waiting' ? (
          <p className="max-w-6xl mx-auto text-center text-sm text-th-ink-soft py-3 px-4">
            ⏳ Waiting for <b>{chatInfo?.otherUser?.display_name || 'this person'}</b> to activate their account.
            You can message them once they do, so everything you send is end-to-end encrypted.
          </p>
        ) : (
        <>
        {e2eState?.kind === 'me_unactivated' && (
          <p className={`max-w-6xl mx-auto text-xs px-2 pb-1 flex justify-between gap-2 ${newMessage.length > UNACTIVATED_MAX_CHARS ? 'text-red-600' : 'text-th-ink-soft'}`}>
            <span>Not activated: text only, up to {UNACTIVATED_MAX_CHARS} characters, not encrypted. No photos, files, voice, video or places until you activate your account.</span>
            <span className="tabular-nums flex-shrink-0">{newMessage.length}/{UNACTIVATED_MAX_CHARS}</span>
          </p>
        )}
        <form onSubmit={handleSendMessage} className="flex items-end gap-2 max-w-6xl mx-auto relative">
          <input
            type="file"
            id="imageInput"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void pickImage(file);
            }}
          />

          <div className="flex items-center mb-1">
            <div className="relative" />
          </div>

          <div className="flex-1 min-w-0 relative flex items-end">
            {isRecording ? (
              <div className="flex-1 flex items-center justify-between px-4 h-12 rounded-2xl relative bg-gradient-to-r from-th-secondary to-th-card border border-th-border shadow-inner overflow-hidden animate-in fade-in zoom-in-95 duration-300">
                <div className="flex items-center gap-3 z-10">
                  <div className="relative flex items-center justify-center">
                    <span className="text-2xl animate-heartbeat inline-block drop-shadow-sm">❤️</span>
                    <span className="absolute -top-1 -right-2 animate-sparkle text-[12px] text-yellow-400">✨</span>
                    <span className="absolute -bottom-1 -right-4 animate-sparkle text-[10px] text-yellow-200" style={{ animationDelay: '0.7s' }}>✨</span>
                    <span className="absolute top-2 -right-6 animate-sparkle text-[8px] text-pink-400" style={{ animationDelay: '1.2s' }}>✨</span>
                  </div>
                  <div className="flex flex-col leading-tight">
                    <span className="text-xs font-bold text-th-ink animate-pulse">Listening to your heart...</span>
                    <span className="text-[10px] text-th-ink-soft italic opacity-80">recording a sweet note</span>
                  </div>
                </div>
                <div className="font-mono text-sm font-bold text-th-ink-soft z-10 bg-th-card/80 px-3 py-1 rounded-full shadow-sm border border-white/50">
                  {formatDuration(recordingDuration)}
                </div>
              </div>
            ) : recordedAudioUrl ? (
              <div className="flex-1 flex items-center gap-2 px-2 h-12 rounded-2xl border-2 overflow-hidden animate-in slide-in-from-left-2 duration-300 bg-th-secondary border-th-border">
                <button
                  type="button"
                  onClick={() => { setRecordedAudioUrl(null); setAudioBlob(null); }}
                  aria-label="Discard voice note"
                  className="p-1.5 hover:bg-th-card-hover rounded-full transition-all hover:rotate-90 text-th-danger"
                >
                  <X className="w-5 h-5" />
                </button>
                <audio src={recordedAudioUrl} controls className="flex-1 h-8 scale-95" />
              </div>
            ) : (
              <>
                <textarea
                  ref={textareaRef}
                  value={newMessage}
                  inputMode="none"
                  onFocus={() => setShowSweetKeyboard(true)}
                  onChange={(e) => {
                    setNewMessage(e.target.value);
                    handleTyping();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage(e);
                    }
                  }}
                  placeholder="Spread love..."
                  rows={1}
                  className={`w-full pl-4 py-2.5 border rounded-2xl focus:outline-none focus:ring-2 resize-none transition-all
                    ${isTextareaOverflowing ? 'pr-5 overflow-y-auto' : 'pr-4 overflow-y-hidden scrollbar-hide'}
                    bg-th-input border-th-border text-th-ink placeholder:text-th-ink-faint caret-th-primary focus:ring-th-primary/50`}
                  style={{ maxHeight: `${TEXTAREA_MAX_HEIGHT}px`, minHeight: '44px', lineHeight: '1.5', fontSize: '16px' }}
                />
                {newMessage.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNewMessage('')}
                    className={`absolute -top-2 -right-2 z-10 w-6 h-6 flex items-center justify-center rounded-full bg-th-card shadow-sm transition-colors border-2 border-th-primary text-th-link hover:bg-th-card-hover`}
                    aria-label="Clear message"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2 mb-0.5">
            {/* Hide the voice button once the user starts typing — the textarea
                (flex-1) then expands into the freed space. Kept while recording
                so it doubles as the stop button. */}
            {(isRecording || !newMessage.trim()) && (
              <button
                type="button"
                onClick={handleMicClick}
                className={`p-3 rounded-full transition-all flex-shrink-0 relative ${e2eState?.kind === 'me_unactivated' && !isRecording ? 'opacity-40' : ''} ${
                  isRecording
                    ? 'bg-red-500 text-white scale-110 shadow-[0_0_15px_rgba(239,68,68,0.5)]'
                    : 'text-th-link bg-th-secondary hover:bg-th-card-hover'
                }`}
              >
                {isRecording ? (
                  <div className="w-5 h-5 bg-white rounded-sm animate-pulse" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
                {isRecording && (
                  <span className="absolute inset-0 rounded-full border-4 border-red-500 animate-ping opacity-25"></span>
                )}
              </button>
            )}

            <button
              type="submit"
              disabled={(!newMessage.trim() && !selectedFile && !audioBlob && !selectedDoc && !selectedVideo) || isRecording}
              className={`p-3 rounded-full transition-all active:scale-95 flex-shrink-0 ${
                (newMessage.trim() || selectedFile || audioBlob || selectedDoc || selectedVideo)
                  ? 'bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine shadow-md'
                  : 'bg-th-secondary text-th-ink-faint'
              }`}
            >
              <Send className="w-5 h-5" />
            </button>
          </div>
        </form>
        </>
        )}
      </div>

      {showSweetKeyboard && (
        <SweetKeyboard
          newMessage={newMessage}
          mediaBlocked={e2eState?.kind === 'me_unactivated'}
          onDocsClick={() => fileInputRef.current?.click()}
          onInput={handleKeyboardInput}
          onDelete={handleKeyboardDelete}
          onSend={handleKeyboardSend}
        />
      )}

      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        className="hidden"
        accept=".pdf,.doc,.docx,.txt,.zip,.rar,audio/*"
      />

      {activeCall && chatInfo?.otherUser && (
        <CallOverlay
          type={activeCall.type}
          direction={activeCall.direction}
          userName={chatInfo.otherUser.display_name}
          userAvatar={chatInfo.otherUser.avatar_url}
          theme={theme}
          localStream={localStream}
          remoteStream={remoteStream}
          onAccept={async () => {
            try {
              await acceptCall();
            } catch (err) {
              console.error('Failed to accept call:', err);
              showError("Couldn't join the call. Check camera/microphone permissions.");
            }
          }}
          onReject={rejectCall}
          onHangUp={hangUp}
        />
      )}

      {showProfileView && chatInfo?.otherUser && (
        <UserProfileView
          userId={chatInfo.otherUser.id}
          theme={theme}
          onClose={() => setShowProfileView(false)}
        />
      )}

      {showE2eInfo && (
        <E2eInfoSheet
          name={chatInfo.otherUser?.display_name || chatInfo.name || ''}
          isSelf={isSelfChatId(chatInfo.id)}
          onClose={() => setShowE2eInfo(false)}
          onCandyCheck={security ? () => { setShowE2eInfo(false); setSecuritySheet('candy'); } : undefined}
        />
      )}

      {securitySheet === 'candy' && security && (
        <CandyCheckSheet
          name={chatInfo.otherUser?.display_name || 'them'}
          security={security}
          onClose={() => setSecuritySheet(null)}
          onMatch={() => {
            if (!user?.id) return;
            confirmCandyMatch(user.id, security.userId, security.fp);
            setSecurity({ ...security, changed: false, checked: true, checkedAt: Date.now() });
            setSecuritySheet(null);
            showSuccess('Candy Check done ✅ Nobody is in the middle.');
          }}
        />
      )}
      {securitySheet === 'explain' && security && (
        <KeyChangeExplainSheet
          name={chatInfo.otherUser?.display_name || 'This person'}
          onClose={() => setSecuritySheet(null)}
          onCheck={() => setSecuritySheet('candy')}
          onAccept={() => setSecuritySheet('accept')}
        />
      )}
      {securitySheet === 'accept' && security && (
        <KeyChangeAcceptSheet
          name={chatInfo.otherUser?.display_name || 'this person'}
          onClose={() => setSecuritySheet(null)}
          onCheck={() => setSecuritySheet('candy')}
          onAcceptAnyway={() => {
            if (!user?.id) return;
            acceptNewKeys(user.id, security.userId, security.fp);
            setSecurity({ ...security, changed: false, checked: false, checkedAt: null });
            setSecuritySheet(null);
          }}
        />
      )}

      {showThemeSheet && (
        <ChatThemeSheet
          chatId={chatInfo.id}
          partnerName={chatInfo.otherUser?.display_name || chatInfo.name || 'them'}
          isSelfChat={isSelfChatId(chatInfo.id)}
          current={chatTheme}
          onClose={() => setShowThemeSheet(false)}
        />
      )}

      {mediaViewer && (
        <ImageViewerModal
          images={mediaViewer.urls}
          initialIndex={mediaViewer.index}
          onClose={() => setMediaViewer(null)}
          keepsake={chatInfo ? { chatId: chatInfo.id, urls: mediaViewer.photoUrls } : undefined}
        />
      )}
    </div>
    </PanelThemeScope>
  );
}
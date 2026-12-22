import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  MessageSquare,
  Search,
  Send,
  ShieldCheck,
  Store,
} from 'lucide-react';
import {
  buildConversationId,
  computeConversationSafetyCode,
  decryptChatPayload,
  encryptChatPayload,
} from '../lib/e2ee';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  ChatLaunchTarget,
  ChatPublicKeyRecord,
  ConversationRecord,
  DecryptedChatMessage,
  EncryptedMessageRecord,
} from '../types/marketplace';
import { useMarketplaceAuth } from './FirebaseProvider';

interface MessagesViewProps {
  launchTarget: ChatLaunchTarget | null;
  onConsumeLaunchTarget: () => void;
  onBackToShop: () => void;
}

interface ActiveThreadSelection {
  conversationId: string;
  buyerId: string;
  buyerName: string;
  sellerId: string;
  sellerName: string;
  peerId: string;
  peerName: string;
  peerRole: 'buyer' | 'seller';
  productId?: string;
  productTitle?: string;
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'object' && val !== null) {
    if ('toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
      return (val as { seconds: number }).seconds * 1000;
    }
  }
  if (typeof val === 'number') return val;
  return 0;
}

function formatChatTime(ms: number): string {
  if (!ms) return 'Now';
  const date = new Date(ms);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function MessagesView({
  launchTarget,
  onConsumeLaunchTarget,
  onBackToShop,
}: MessagesViewProps) {
  const {
    firebaseUser,
    userProfile,
    isAdmin,
    products,
    e2eeIdentity,
    ensureE2eeIdentity,
    signInWithGoogle,
  } = useMarketplaceAuth();

  const uid = firebaseUser?.uid || '';

  const [buyerConvs, setBuyerConvs] = useState<ConversationRecord[]>([]);
  const [sellerConvs, setSellerConvs] = useState<ConversationRecord[]>([]);
  const [convsLoaded, setConvsLoaded] = useState(false);
  const [previewMap, setPreviewMap] = useState<Record<string, string>>({});

  const [selectedThread, setSelectedThread] = useState<ActiveThreadSelection | null>(null);
  const [peerKeyRecord, setPeerKeyRecord] = useState<ChatPublicKeyRecord | null>(null);
  const [peerKeyLoading, setPeerKeyLoading] = useState(false);
  const [safetyCode, setSafetyCode] = useState<string>('');
  const [showKeyDetails, setShowKeyDetails] = useState(false);

  const [rawMessages, setRawMessages] = useState<EncryptedMessageRecord[]>([]);
  const [decryptedMessages, setDecryptedMessages] = useState<DecryptedChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Deduplicate active sellers from live catalog for starting new chats
  const availableStudios = useMemo(() => {
    const map = new Map<
      string,
      { sellerId: string; sellerName: string; originLabel: string; sampleProductId: string; sampleProductTitle: string }
    >();
    for (const p of products) {
      if (!p.vendorId || p.vendorId === uid) continue;
      if (!map.has(p.vendorId)) {
        map.set(p.vendorId, {
          sellerId: p.vendorId,
          sellerName: p.vendorName,
          originLabel: `${p.originCity}, ${p.originCountry}`,
          sampleProductId: p.id,
          sampleProductTitle: p.title,
        });
      }
    }
    return Array.from(map.values());
  }, [products, uid]);

  // Merge buyer + seller conversations
  const conversations = useMemo(() => {
    const merged = new Map<string, ConversationRecord>();
    for (const c of buyerConvs) merged.set(c.id, c);
    for (const c of sellerConvs) merged.set(c.id, c);
    return Array.from(merged.values()).sort(
      (a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt)
    );
  }, [buyerConvs, sellerConvs]);

  const filteredConversations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const peerName = c.buyerId === uid ? c.sellerName : c.buyerName;
      return (
        peerName.toLowerCase().includes(q) ||
        (c.lastProductTitle || '').toLowerCase().includes(q)
      );
    });
  }, [conversations, searchTerm, uid]);

  const activeConversationRecord = useMemo(
    () =>
      selectedThread
        ? conversations.find((c) => c.id === selectedThread.conversationId) || null
        : null,
    [conversations, selectedThread]
  );

  // Subscribe to conversations for current user (as buyer and as seller)
  useEffect(() => {
    if (!uid) {
      setBuyerConvs([]);
      setSellerConvs([]);
      setConvsLoaded(true);
      return;
    }

    const buyerQ = query(
      collection(db, 'conversations'),
      where('buyerId', '==', uid),
      limit(50)
    );
    const sellerQ = query(
      collection(db, 'conversations'),
      where('sellerId', '==', uid),
      limit(50)
    );

    const unsubBuyer = onSnapshot(
      buyerQ,
      (snap) => {
        setBuyerConvs(
          snap.docs.map((d) => ({
            ...(d.data() as Omit<ConversationRecord, 'id'>),
            id: d.id,
          }))
        );
        setConvsLoaded(true);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'conversations');
      }
    );

    const unsubSeller = onSnapshot(
      sellerQ,
      (snap) => {
        setSellerConvs(
          snap.docs.map((d) => ({
            ...(d.data() as Omit<ConversationRecord, 'id'>),
            id: d.id,
          }))
        );
        setConvsLoaded(true);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'conversations');
      }
    );

    return () => {
      unsubBuyer();
      unsubSeller();
    };
  }, [uid]);

  // Decrypt sidebar conversation previews locally
  useEffect(() => {
    if (!uid || !e2eeIdentity || conversations.length === 0) return;
    let active = true;
    const run = async () => {
      const next: Record<string, string> = {};
      for (const conv of conversations) {
        if (
          !conv.lastCiphertext ||
          !conv.lastIv ||
          !conv.lastSenderId ||
          !conv.lastSenderPubJwk ||
          !conv.lastRecipientPubJwk ||
          !conv.lastSenderFingerprint ||
          !conv.lastRecipientFingerprint
        ) {
          next[conv.id] = 'Encrypted chat ready';
          continue;
        }
        const recipientId = conv.lastSenderId === conv.buyerId ? conv.sellerId : conv.buyerId;
        const result = await decryptChatPayload({
          myUid: uid,
          myIdentity: e2eeIdentity,
          conversationId: conv.id,
          senderId: conv.lastSenderId,
          recipientId,
          ciphertext: conv.lastCiphertext,
          iv: conv.lastIv,
          senderPubJwk: conv.lastSenderPubJwk,
          recipientPubJwk: conv.lastRecipientPubJwk,
          senderFingerprint: conv.lastSenderFingerprint,
          recipientFingerprint: conv.lastRecipientFingerprint,
        });
        next[conv.id] = result.ok ? result.text : result.error;
      }
      if (active) setPreviewMap(next);
    };
    void run();
    return () => {
      active = false;
    };
  }, [conversations, e2eeIdentity, uid]);

  // Open chat requested from ProductDetailModal
  useEffect(() => {
    if (!launchTarget || !uid) return;
    if (launchTarget.sellerId === uid) {
      // Admin clicked Message Seller on own listing: open their seller inbox
      setChatError(null);
      onConsumeLaunchTarget();
      return;
    }

    const buyerName =
      userProfile?.displayName ||
      firebaseUser?.displayName ||
      firebaseUser?.email?.split('@')[0] ||
      'Buyer';
    const convId = buildConversationId(uid, launchTarget.sellerId);
    setSelectedThread({
      conversationId: convId,
      buyerId: uid,
      buyerName,
      sellerId: launchTarget.sellerId,
      sellerName: launchTarget.sellerName,
      peerId: launchTarget.sellerId,
      peerName: launchTarget.sellerName,
      peerRole: 'seller',
      productId: launchTarget.productId,
      productTitle: launchTarget.productTitle,
    });
    setMobileShowThread(true);
    setChatError(null);
    onConsumeLaunchTarget();
  }, [
    launchTarget,
    uid,
    userProfile?.displayName,
    firebaseUser?.displayName,
    firebaseUser?.email,
    onConsumeLaunchTarget,
  ]);

  // Auto-select first conversation on desktop if none selected
  useEffect(() => {
    if (selectedThread || launchTarget || conversations.length === 0 || !uid) return;
    const first = conversations[0];
    const isBuyer = first.buyerId === uid;
    setSelectedThread({
      conversationId: first.id,
      buyerId: first.buyerId,
      buyerName: first.buyerName,
      sellerId: first.sellerId,
      sellerName: first.sellerName,
      peerId: isBuyer ? first.sellerId : first.buyerId,
      peerName: isBuyer ? first.sellerName : first.buyerName,
      peerRole: isBuyer ? 'seller' : 'buyer',
      productId: first.lastProductId,
      productTitle: first.lastProductTitle,
    });
  }, [conversations, launchTarget, selectedThread, uid]);

  // Load peer's E2EE public key whenever active thread changes
  const fetchPeerKey = useCallback(async (peerId: string) => {
    setPeerKeyLoading(true);
    setPeerKeyRecord(null);
    setSafetyCode('');
    const path = `chatPublicKeys/${peerId}`;
    try {
      const snap = await getDoc(doc(db, 'chatPublicKeys', peerId));
      if (snap.exists()) {
        const record = snap.data() as ChatPublicKeyRecord;
        setPeerKeyRecord(record);
      } else {
        setPeerKeyRecord(null);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    } finally {
      setPeerKeyLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedThread?.peerId || !uid) return;
    void fetchPeerKey(selectedThread.peerId);
  }, [selectedThread?.peerId, uid, fetchPeerKey]);

  // Compute shared safety verification code when both fingerprints exist
  useEffect(() => {
    if (!e2eeIdentity?.fingerprint || !peerKeyRecord?.fingerprint) {
      setSafetyCode('');
      return;
    }
    let active = true;
    void computeConversationSafetyCode(
      e2eeIdentity.fingerprint,
      peerKeyRecord.fingerprint
    ).then((code) => {
      if (active) setSafetyCode(code);
    });
    return () => {
      active = false;
    };
  }, [e2eeIdentity?.fingerprint, peerKeyRecord?.fingerprint]);

  // Subscribe to messages for the active persisted conversation
  useEffect(() => {
    if (!uid || !selectedThread || !activeConversationRecord) {
      setRawMessages([]);
      setDecryptedMessages([]);
      setMessagesLoading(false);
      return;
    }

    setMessagesLoading(true);
    const msgPath = `conversations/${selectedThread.conversationId}/messages`;
    const msgQ = query(
      collection(db, msgPath),
      orderBy('createdAt', 'asc'),
      limit(200)
    );

    const unsubscribe = onSnapshot(
      msgQ,
      (snap) => {
        const rows: EncryptedMessageRecord[] = snap.docs.map((d) => ({
          ...(d.data() as Omit<EncryptedMessageRecord, 'id'>),
          id: d.id,
        }));
        setRawMessages(rows);
        setMessagesLoading(false);
      },
      (error) => {
        setMessagesLoading(false);
        handleFirestoreError(error, OperationType.LIST, msgPath);
      }
    );

    return unsubscribe;
  }, [uid, selectedThread, activeConversationRecord]);

  // Decrypt all messages in active thread client-side
  useEffect(() => {
    if (!uid || !e2eeIdentity || !selectedThread) {
      setDecryptedMessages([]);
      return;
    }
    if (rawMessages.length === 0) {
      setDecryptedMessages([]);
      return;
    }

    let active = true;
    const decryptAll = async () => {
      const results: DecryptedChatMessage[] = await Promise.all(
        rawMessages.map(async (msg) => {
          const decrypted = await decryptChatPayload({
            myUid: uid,
            myIdentity: e2eeIdentity,
            conversationId: selectedThread.conversationId,
            senderId: msg.senderId,
            recipientId: msg.recipientId,
            ciphertext: msg.ciphertext,
            iv: msg.iv,
            senderPubJwk: msg.senderPubJwk,
            recipientPubJwk: msg.recipientPubJwk,
            senderFingerprint: msg.senderFingerprint,
            recipientFingerprint: msg.recipientFingerprint,
          });
          return {
            id: msg.id,
            senderId: msg.senderId,
            recipientId: msg.recipientId,
            text: decrypted.ok ? decrypted.text : '',
            decryptionError: decrypted.ok ? undefined : decrypted.error,
            productId: msg.productId,
            productTitle: msg.productTitle,
            createdAtMs: toTimestampMs(msg.createdAt),
            senderFingerprint: msg.senderFingerprint,
          };
        })
      );
      if (active) {
        setDecryptedMessages(results);
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        });
      }
    };

    void decryptAll();
    return () => {
      active = false;
    };
  }, [rawMessages, e2eeIdentity, selectedThread, uid]);

  const selectExistingConversation = (conv: ConversationRecord) => {
    const isBuyer = conv.buyerId === uid;
    setSelectedThread({
      conversationId: conv.id,
      buyerId: conv.buyerId,
      buyerName: conv.buyerName,
      sellerId: conv.sellerId,
      sellerName: conv.sellerName,
      peerId: isBuyer ? conv.sellerId : conv.buyerId,
      peerName: isBuyer ? conv.sellerName : conv.buyerName,
      peerRole: isBuyer ? 'seller' : 'buyer',
      productId: conv.lastProductId,
      productTitle: conv.lastProductTitle,
    });
    setChatError(null);
    setMobileShowThread(true);
  };

  const startStudioChat = (studio: {
    sellerId: string;
    sellerName: string;
    sampleProductId: string;
    sampleProductTitle: string;
  }) => {
    if (!uid || studio.sellerId === uid) return;
    const buyerName =
      userProfile?.displayName ||
      firebaseUser?.displayName ||
      firebaseUser?.email?.split('@')[0] ||
      'Buyer';
    const convId = buildConversationId(uid, studio.sellerId);
    setSelectedThread({
      conversationId: convId,
      buyerId: uid,
      buyerName,
      sellerId: studio.sellerId,
      sellerName: studio.sellerName,
      peerId: studio.sellerId,
      peerName: studio.sellerName,
      peerRole: 'seller',
      productId: studio.sampleProductId,
      productTitle: studio.sampleProductTitle,
    });
    setChatError(null);
    setMobileShowThread(true);
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!firebaseUser || !uid || !selectedThread) return;

    const plaintext = draftText.trim();
    if (!plaintext) return;
    if (plaintext.length > 2000) {
      setChatError('Message must be 2,000 characters or fewer.');
      return;
    }

    setSending(true);
    setChatError(null);

    try {
      const identity = e2eeIdentity || (await ensureE2eeIdentity());
      if (!identity) {
        setChatError('Your browser does not support Web Crypto encryption keys.');
        return;
      }

      let activePeerKey = peerKeyRecord;
      if (!activePeerKey) {
        const snap = await getDoc(doc(db, 'chatPublicKeys', selectedThread.peerId));
        if (snap.exists()) {
          activePeerKey = snap.data() as ChatPublicKeyRecord;
          setPeerKeyRecord(activePeerKey);
        }
      }

      if (!activePeerKey) {
        setChatError(
          `${selectedThread.peerName} has not activated end-to-end encrypted chat yet. Ask them to sign in once so their encryption key is published.`
        );
        return;
      }

      const convRef = doc(db, 'conversations', selectedThread.conversationId);

      // Ensure parent conversation document exists before writing encrypted message
      if (!activeConversationRecord) {
        const convSnap = await getDoc(convRef);
        if (!convSnap.exists()) {
          try {
            await setDoc(convRef, {
              buyerId: selectedThread.buyerId,
              buyerName: selectedThread.buyerName.slice(0, 80),
              sellerId: selectedThread.sellerId,
              sellerName: selectedThread.sellerName.slice(0, 80),
              ...(selectedThread.productId ? { lastProductId: selectedThread.productId } : {}),
              ...(selectedThread.productTitle
                ? { lastProductTitle: selectedThread.productTitle.slice(0, 120) }
                : {}),
              messageCount: 0,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(
              error,
              OperationType.CREATE,
              `conversations/${selectedThread.conversationId}`
            );
          }
        }
      }

      const encrypted = await encryptChatPayload({
        myIdentity: identity,
        peerPublicJwk: activePeerKey.publicKeyJwk,
        peerFingerprint: activePeerKey.fingerprint,
        conversationId: selectedThread.conversationId,
        senderId: uid,
        recipientId: selectedThread.peerId,
        plaintext,
      });

      const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const msgRef = doc(
        db,
        'conversations',
        selectedThread.conversationId,
        'messages',
        msgId
      );

      const batch = writeBatch(db);
      batch.set(msgRef, {
        conversationId: selectedThread.conversationId,
        senderId: uid,
        recipientId: selectedThread.peerId,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        senderPubJwk: encrypted.senderPubJwk,
        recipientPubJwk: encrypted.recipientPubJwk,
        senderFingerprint: encrypted.senderFingerprint,
        recipientFingerprint: encrypted.recipientFingerprint,
        ...(selectedThread.productId ? { productId: selectedThread.productId } : {}),
        ...(selectedThread.productTitle
          ? { productTitle: selectedThread.productTitle.slice(0, 120) }
          : {}),
        createdAt: serverTimestamp(),
      });

      batch.update(convRef, {
        ...(selectedThread.productId ? { lastProductId: selectedThread.productId } : {}),
        ...(selectedThread.productTitle
          ? { lastProductTitle: selectedThread.productTitle.slice(0, 120) }
          : {}),
        lastSenderId: uid,
        lastCiphertext: encrypted.ciphertext,
        lastIv: encrypted.iv,
        lastSenderPubJwk: encrypted.senderPubJwk,
        lastRecipientPubJwk: encrypted.recipientPubJwk,
        lastSenderFingerprint: encrypted.senderFingerprint,
        lastRecipientFingerprint: encrypted.recipientFingerprint,
        messageCount: increment(1),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setDraftText('');
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('{"error":')) {
        throw error;
      }
      setChatError(
        error instanceof Error ? error.message : 'Could not send encrypted message.'
      );
    } finally {
      setSending(false);
    }
  };

  if (!firebaseUser) {
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-6 py-16">
        <div className="bg-[#121933] border border-white/10 rounded-3xl p-8 md:p-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <Lock className="w-7 h-7 text-[#86EFAC]" />
          <h1 className="mt-4 text-3xl font-semibold text-[#F5F3EE]">
            End-to-End Encrypted Buyer & Seller Chat
          </h1>
          <p className="mt-2 text-sm text-[#B8B5AE] leading-relaxed">
            Sign in with your verified Google account to exchange private encrypted messages directly with sellers.
          </p>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="mt-6 px-6 py-3 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] cursor-pointer"
          >
            Sign in with Gmail
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-5 sm:px-6 py-8 md:py-12 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-white/10">
        <div>
          <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
            End-to-End Encrypted · ECDH P-256 & AES-256-GCM
          </p>
          <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE]">
            Buyer & Seller Messages
          </h1>
          <p className="mt-1.5 text-sm text-[#B8B5AE]">
            {isAdmin
              ? 'Reply privately to buyers. Messages are encrypted on each sender device before leaving the browser.'
              : 'Chat directly with verified sellers. Only your browser and the seller can decrypt your messages.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setShowKeyDetails((prev) => !prev)}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] bg-[#121933] border border-white/15 rounded-xl text-xs font-medium text-[#F5F3EE] hover:border-[#6EE7B7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <KeyRound className="w-4 h-4 text-[#86EFAC]" />
            <span>
              {e2eeIdentity ? `Key · ${e2eeIdentity.fingerprint.slice(0, 9)}` : 'Device Key'}
            </span>
          </button>

          <button
            type="button"
            onClick={onBackToShop}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] bg-[#0B1020] border border-white/15 rounded-xl text-xs font-medium text-[#B8B5AE] hover:text-[#F5F3EE] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Browse Shop</span>
          </button>
        </div>
      </div>

      {/* Expandable Key Fingerprint & Verification Info */}
      {showKeyDetails && (
        <div className="bg-[#121933] border border-white/10 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
          <div className="space-y-1.5">
            <p className="text-[#86EFAC] font-medium uppercase tracking-[0.1em]">
              Your Local Device Key Fingerprint
            </p>
            <p className="font-mono-data text-sm text-[#F5F3EE]">
              {e2eeIdentity?.fingerprint || 'Initializing keypair...'}
            </p>
            <p className="text-[#B8B5AE] leading-relaxed">
              Your private key is non-extractable and stored only in this browser&apos;s IndexedDB. Plaintext messages are never saved to the database.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="text-[#86EFAC] font-medium uppercase tracking-[0.1em]">
              Active Conversation Safety Number
            </p>
            <p className="font-mono-data text-sm text-[#F5F3EE]">
              {safetyCode || 'Select a conversation with an active peer key'}
            </p>
            {peerKeyRecord && (
              <p className="text-[#B8B5AE]">
                {selectedThread?.peerName}&apos;s key:{' '}
                <span className="font-mono-data text-[#F5F3EE]">
                  {peerKeyRecord.fingerprint}
                </span>
              </p>
            )}
          </div>
        </div>
      )}

      {/* Two-Column Inbox + Encrypted Chat Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[560px]">
        {/* Left: Conversation List & Available Sellers */}
        <aside
          className={`lg:col-span-4 bg-[#121933] border border-white/10 rounded-3xl p-4 sm:p-5 flex flex-col gap-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)] ${
            mobileShowThread ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="relative">
            <Search className="w-4 h-4 text-[#B8B5AE] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search chats or products..."
              className="w-full pl-10 pr-3 py-2.5 min-h-[42px] text-xs sm:text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/10 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
            />
          </div>

          <div className="flex-1 overflow-y-auto space-y-5 pr-0.5">
            <div className="space-y-2">
              <p className="text-[11px] uppercase tracking-[0.12em] text-[#B8B5AE] px-1">
                Encrypted Threads ({filteredConversations.length})
              </p>

              {!convsLoaded ? (
                <p className="text-xs text-[#B8B5AE] px-1 py-4">Loading conversations...</p>
              ) : filteredConversations.length === 0 ? (
                <div className="p-4 bg-[#0B1020] border border-white/10 rounded-2xl text-xs text-[#B8B5AE] leading-relaxed">
                  {isAdmin
                    ? 'No buyer messages yet. When shoppers message you from a product page, their encrypted chats appear here.'
                    : 'No encrypted conversations yet. Pick a seller studio below or click Message Seller on any product.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredConversations.map((conv) => {
                    const isBuyer = conv.buyerId === uid;
                    const peerName = isBuyer ? conv.sellerName : conv.buyerName;
                    const peerRole = isBuyer ? 'Seller' : 'Buyer';
                    const active = selectedThread?.conversationId === conv.id;
                    const timeLabel = formatChatTime(toTimestampMs(conv.updatedAt));
                    const preview = previewMap[conv.id] || 'Decrypting...';

                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => selectExistingConversation(conv)}
                        className={`w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                          active
                            ? 'bg-[#17203F] border-[#6EE7B7]'
                            : 'bg-[#0B1020] border-white/10 hover:border-[#6EE7B7]/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#F5F3EE] truncate">
                            {peerName}
                          </span>
                          <span className="text-[11px] font-mono-data text-[#B8B5AE] shrink-0">
                            {timeLabel}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#86EFAC]">
                          <Lock className="w-3 h-3 shrink-0" />
                          <span>{peerRole}</span>
                          {conv.lastProductTitle && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate text-[#B8B5AE]">
                                {conv.lastProductTitle}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="mt-1.5 text-xs text-[#D8D4CC] truncate">{preview}</p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {availableStudios.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-white/10">
                <p className="text-[11px] uppercase tracking-[0.12em] text-[#B8B5AE] px-1">
                  Start Chat with a Seller
                </p>
                <div className="space-y-2">
                  {availableStudios.map((studio) => (
                    <button
                      key={studio.sellerId}
                      type="button"
                      onClick={() => startStudioChat(studio)}
                      className="w-full text-left p-3 bg-[#0B1020] border border-white/10 rounded-2xl hover:border-[#6EE7B7]/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F5F3EE] truncate flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-[#86EFAC] shrink-0" />
                          <span className="truncate">{studio.sellerName}</span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#B8B5AE] truncate">
                          {studio.originLabel} · {studio.sampleProductTitle}
                        </p>
                      </div>
                      <span className="text-[11px] font-medium text-[#86EFAC] shrink-0 whitespace-nowrap">
                        Message
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Right: Active Encrypted Conversation */}
        <div
          className={`lg:col-span-8 bg-[#121933] border border-white/10 rounded-3xl flex flex-col overflow-hidden shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)] min-h-[540px] max-h-[75vh] ${
            mobileShowThread ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!selectedThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <div className="p-3 bg-[#0B1020] border border-white/10 rounded-2xl text-[#86EFAC]">
                <MessageSquare className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-semibold text-[#F5F3EE]">
                Select or start an encrypted conversation
              </h2>
              <p className="text-sm text-[#B8B5AE] max-w-md leading-relaxed">
                Choose a thread on the left or open any product in the shop and click Message Seller to start an end-to-end encrypted chat.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-4 sm:px-6 py-4 border-b border-white/10 bg-[#0E152B] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowThread(false)}
                    className="lg:hidden p-2 -ml-1 min-h-[40px] min-w-[40px] flex items-center justify-center text-[#B8B5AE] hover:text-[#F5F3EE] rounded-lg cursor-pointer"
                    aria-label="Back to conversations"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-base sm:text-lg font-semibold text-[#F5F3EE] truncate">
                        {selectedThread.peerName}
                      </h2>
                      <span className="text-xs text-[#86EFAC] shrink-0">
                        · {selectedThread.peerRole === 'seller' ? 'Seller' : 'Buyer'}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#B8B5AE]">
                      <span className="inline-flex items-center gap-1 text-[#D8D4CC]">
                        <ShieldCheck className="w-3.5 h-3.5 text-[#86EFAC]" />
                        End-to-End Encrypted
                      </span>
                      {selectedThread.productTitle && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-[260px]">
                            Item: {selectedThread.productTitle}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {safetyCode && (
                  <button
                    type="button"
                    onClick={() => setShowKeyDetails((prev) => !prev)}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0B1020] border border-white/10 rounded-xl text-[11px] font-mono-data text-[#B8B5AE] hover:text-[#F5F3EE] hover:border-[#6EE7B7]/40 shrink-0 cursor-pointer"
                    title="Compare safety code with the other participant"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#86EFAC]" />
                    <span>Verify Keys</span>
                  </button>
                )}
              </div>

              {/* Messages Feed */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-4 bg-[#0B1020]/50">
                {peerKeyLoading ? (
                  <p className="text-xs text-[#B8B5AE]">Checking participant encryption key...</p>
                ) : !peerKeyRecord ? (
                  <div className="p-4 bg-[#121933] border border-[#6EE7B7]/35 rounded-2xl text-xs text-[#D8D4CC] flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-[#86EFAC] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold text-[#F5F3EE]">
                        Encryption key pending for {selectedThread.peerName}
                      </p>
                      <p className="text-[#B8B5AE] leading-relaxed">
                        End-to-end encryption requires both buyer and seller to have an active public key. {selectedThread.peerName} just needs to sign in once so their browser publishes their encryption key.
                      </p>
                    </div>
                  </div>
                ) : null}

                {messagesLoading ? (
                  <p className="text-xs text-[#B8B5AE]">Decrypting message history...</p>
                ) : decryptedMessages.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <Lock className="w-5 h-5 text-[#86EFAC] mx-auto" />
                    <p className="text-sm font-medium text-[#F5F3EE]">
                      Encrypted channel ready
                    </p>
                    <p className="text-xs text-[#B8B5AE] max-w-sm mx-auto leading-relaxed">
                      Send a message below. Every message is encrypted with AES-256-GCM using keys derived exclusively on your devices.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {decryptedMessages.map((msg) => {
                      const isMine = msg.senderId === uid;
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[85%] sm:max-w-[72%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                              isMine
                                ? 'bg-[#6EE7B7] text-[#0B1020] font-medium'
                                : 'bg-[#17203F] text-[#F5F3EE] border border-white/10'
                            }`}
                          >
                            {msg.productTitle && (
                              <p
                                className={`text-[10px] uppercase tracking-[0.1em] mb-1 ${
                                  isMine ? 'text-[#0B1020]/75' : 'text-[#86EFAC]'
                                }`}
                              >
                                Re: {msg.productTitle}
                              </p>
                            )}
                            {msg.decryptionError ? (
                              <p className="text-xs italic opacity-85">
                                {msg.decryptionError}
                              </p>
                            ) : (
                              <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                            )}
                          </div>
                          <div className="mt-1 px-1 flex items-center gap-1.5 text-[10px] font-mono-data text-[#8E8B84]">
                            <Lock className="w-2.5 h-2.5" />
                            <span>{formatChatTime(msg.createdAtMs)}</span>
                          </div>
                        </div>
                      );
                    })}
                    <div ref={messagesEndRef} />
                  </div>
                )}
              </div>

              {/* Message Composer */}
              <form
                onSubmit={handleSendMessage}
                className="p-3 sm:p-4 border-t border-white/10 bg-[#0E152B] space-y-2.5"
              >
                {chatError && (
                  <div className="p-2.5 bg-[#14532D]/40 border border-[#6EE7B7]/40 rounded-xl text-xs text-[#BBF7D0] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{chatError}</span>
                  </div>
                )}

                <div className="flex items-end gap-2.5">
                  <textarea
                    rows={1}
                    maxLength={2000}
                    value={draftText}
                    disabled={!peerKeyRecord || sending}
                    onChange={(e) => setDraftText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendMessage();
                      }
                    }}
                    placeholder={
                      peerKeyRecord
                        ? `Write an encrypted message to ${selectedThread.peerName}...`
                        : 'Waiting for recipient encryption key...'
                    }
                    className="flex-1 px-3.5 py-3 min-h-[46px] max-h-32 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7] resize-none disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={!peerKeyRecord || sending || !draftText.trim()}
                    className="px-4 sm:px-5 py-3 min-h-[46px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] disabled:opacity-45 inline-flex items-center gap-2 shrink-0 whitespace-nowrap transition-all cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>{sending ? 'Encrypting...' : 'Send'}</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

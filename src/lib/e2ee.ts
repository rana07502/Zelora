import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import type { E2eePublicJwk } from '../types/marketplace';
import { db, handleFirestoreError, OperationType } from './firebase';

const IDB_NAME = 'meridian-e2ee-store';
const IDB_VERSION = 1;
const IDB_STORE = 'identityKeys';

export interface E2eeIdentity {
  uid: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicJwk: E2eePublicJwk;
  fingerprint: string;
}

interface StoredKeyRecord {
  uid: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicJwk: E2eePublicJwk;
  fingerprint: string;
}

const memoryIdentityCache = new Map<string, E2eeIdentity>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function openKeyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readStoredKey(uid: string): Promise<StoredKeyRecord | null> {
  const database = await openKeyDb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(uid);
      req.onsuccess = () => resolve((req.result as StoredKeyRecord | undefined) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeStoredKey(record: StoredKeyRecord): Promise<void> {
  const database = await openKeyDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function computeKeyFingerprint(jwk: E2eePublicJwk): Promise<string> {
  const canonical = new TextEncoder().encode(`${jwk.kty}:${jwk.crv}:${jwk.x}:${jwk.y}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', canonical);
  const bytes = new Uint8Array(hashBuffer).slice(0, 8);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return `${hex.slice(0, 4)} ${hex.slice(4, 8)} ${hex.slice(8, 12)} ${hex.slice(12, 16)}`;
}

export async function computeConversationSafetyCode(fpA: string, fpB: string): Promise<string> {
  const ordered = [fpA, fpB].sort().join('|');
  const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ordered));
  const bytes = new Uint8Array(hashBuffer).slice(0, 8);
  const digits = Array.from(bytes)
    .map((b) => String(b).padStart(3, '0'))
    .join('');
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)} ${digits.slice(12, 16)}`;
}

export function buildConversationId(buyerId: string, sellerId: string): string {
  return `${buyerId}__${sellerId}`;
}

export async function getOrCreateLocalIdentity(uid: string): Promise<E2eeIdentity> {
  const cached = memoryIdentityCache.get(uid);
  if (cached) return cached;

  const stored = await readStoredKey(uid);
  if (stored?.privateKey && stored?.publicKey && stored?.publicJwk?.x && stored?.publicJwk?.y) {
    const identity: E2eeIdentity = {
      uid,
      privateKey: stored.privateKey,
      publicKey: stored.publicKey,
      publicJwk: stored.publicJwk,
      fingerprint: stored.fingerprint,
    };
    memoryIdentityCache.set(uid, identity);
    return identity;
  }

  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );

  const exported = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  if (!exported.x || !exported.y) {
    throw new Error('Failed to export ECDH public key.');
  }

  const publicJwk: E2eePublicJwk = {
    kty: 'EC',
    crv: 'P-256',
    x: exported.x,
    y: exported.y,
  };
  const fingerprint = await computeKeyFingerprint(publicJwk);

  const record: StoredKeyRecord = {
    uid,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicJwk,
    fingerprint,
  };
  await writeStoredKey(record);
  memoryIdentityCache.set(uid, record);
  return record;
}

export async function syncUserChatPublicKey(params: {
  uid: string;
  displayName: string;
  isSeller: boolean;
  emailVerified: boolean;
}): Promise<E2eeIdentity | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const identity = await getOrCreateLocalIdentity(params.uid);
  if (!params.emailVerified) return identity;

  const keyPath = `chatPublicKeys/${params.uid}`;
  const cleanName = params.displayName.trim().slice(0, 80) || 'Meridian Member';
  const roleLabel = params.isSeller ? 'seller' : 'buyer';

  try {
    const ref = doc(db, 'chatPublicKeys', params.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as {
        fingerprint?: string;
        displayName?: string;
        roleLabel?: string;
      };
      if (
        existing.fingerprint === identity.fingerprint &&
        existing.displayName === cleanName &&
        existing.roleLabel === roleLabel
      ) {
        return identity;
      }
    }

    await setDoc(ref, {
      uid: params.uid,
      displayName: cleanName,
      roleLabel,
      publicKeyJwk: identity.publicJwk,
      fingerprint: identity.fingerprint,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, keyPath);
  }
  return identity;
}

async function deriveConversationAesKey(
  myPrivateKey: CryptoKey,
  peerPublicJwk: E2eePublicJwk,
  conversationId: string
): Promise<CryptoKey> {
  const peerKey = await crypto.subtle.importKey(
    'jwk',
    peerPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    myPrivateKey,
    256
  );

  const hkdfBaseKey = await crypto.subtle.importKey(
    'raw',
    sharedBits,
    'HKDF',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(conversationId),
      info: new TextEncoder().encode('meridian-e2ee-chat-v1'),
    },
    hkdfBaseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptChatPayload(params: {
  myIdentity: E2eeIdentity;
  peerPublicJwk: E2eePublicJwk;
  peerFingerprint: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  plaintext: string;
}): Promise<{
  ciphertext: string;
  iv: string;
  senderPubJwk: E2eePublicJwk;
  recipientPubJwk: E2eePublicJwk;
  senderFingerprint: string;
  recipientFingerprint: string;
}> {
  const aesKey = await deriveConversationAesKey(
    params.myIdentity.privateKey,
    params.peerPublicJwk,
    params.conversationId
  );

  const ivBytes = crypto.getRandomValues(new Uint8Array(12));
  const aad = new TextEncoder().encode(
    `${params.conversationId}|${params.senderId}|${params.recipientId}`
  );
  const plaintextBytes = new TextEncoder().encode(params.plaintext);

  const encryptedBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(ivBytes),
      additionalData: toArrayBuffer(aad),
    },
    aesKey,
    toArrayBuffer(plaintextBytes)
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    iv: bytesToBase64(ivBytes),
    senderPubJwk: params.myIdentity.publicJwk,
    recipientPubJwk: params.peerPublicJwk,
    senderFingerprint: params.myIdentity.fingerprint,
    recipientFingerprint: params.peerFingerprint,
  };
}

export async function decryptChatPayload(params: {
  myUid: string;
  myIdentity: E2eeIdentity;
  conversationId: string;
  senderId: string;
  recipientId: string;
  ciphertext: string;
  iv: string;
  senderPubJwk: E2eePublicJwk;
  recipientPubJwk: E2eePublicJwk;
  senderFingerprint: string;
  recipientFingerprint: string;
}): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const isSender = params.myUid === params.senderId;
  const expectedMyFingerprint = isSender
    ? params.senderFingerprint
    : params.recipientFingerprint;

  if (expectedMyFingerprint !== params.myIdentity.fingerprint) {
    return {
      ok: false,
      error: 'Encrypted with an earlier device key.',
    };
  }

  const peerJwk = isSender ? params.recipientPubJwk : params.senderPubJwk;
  try {
    const aesKey = await deriveConversationAesKey(
      params.myIdentity.privateKey,
      peerJwk,
      params.conversationId
    );
    const aad = new TextEncoder().encode(
      `${params.conversationId}|${params.senderId}|${params.recipientId}`
    );
    const plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(base64ToBytes(params.iv)),
        additionalData: toArrayBuffer(aad),
      },
      aesKey,
      toArrayBuffer(base64ToBytes(params.ciphertext))
    );
    return {
      ok: true,
      text: new TextDecoder().decode(plainBuf),
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to verify or decrypt message.',
    };
  }
}

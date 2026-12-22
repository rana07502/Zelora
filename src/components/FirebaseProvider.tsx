import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { syncUserChatPublicKey, type E2eeIdentity } from '../lib/e2ee';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  CurrencyCode,
  PayoutMethod,
  Product,
  SavedPaymentMethod,
  UserProfile,
  VendorProfile,
} from '../types/marketplace';

const ADMIN_EMAIL = 'ranawasif0039@gmail.com';

interface AuthContextValue {
  authReady: boolean;
  profileLoading: boolean;
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  isAccountVerified: boolean;
  isPrimaryOwner: boolean;
  hasPasscodeAdminGrant: boolean;
  isAdmin: boolean;
  savedCards: SavedPaymentMethod[];
  payoutMethods: PayoutMethod[];
  vendorProfile: VendorProfile | null;
  products: Product[];
  productsLoading: boolean;
  e2eeIdentity: E2eeIdentity | null;
  authBusy: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<User | null>;
  logout: () => Promise<void>;
  refreshProducts: () => Promise<void>;
  refreshUserWallet: () => Promise<void>;
  updatePreferredCurrency: (currency: CurrencyCode) => Promise<void>;
  ensureE2eeIdentity: () => Promise<E2eeIdentity | null>;
}

const FirebaseContext = createContext<AuthContextValue | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [hasPasscodeAdminGrant, setHasPasscodeAdminGrant] = useState(false);
  const [savedCards, setSavedCards] = useState<SavedPaymentMethod[]>([]);
  const [payoutMethods, setPayoutMethods] = useState<PayoutMethod[]>([]);
  const [vendorProfile, setVendorProfile] = useState<VendorProfile | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [e2eeIdentity, setE2eeIdentity] = useState<E2eeIdentity | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const isPrimaryOwner = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified !== false &&
      firebaseUser.email?.toLowerCase() === ADMIN_EMAIL
  );
  const isAdmin = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified !== false &&
      (isPrimaryOwner || hasPasscodeAdminGrant)
  );
  const isAccountVerified = Boolean(
    firebaseUser &&
      userProfile?.gmailVerified === true &&
      typeof userProfile?.contactNumber === 'string' &&
      userProfile.contactNumber.trim().length >= 7
  );

  const refreshProducts = useCallback(async () => {
    setProductsLoading(true);
    try {
      const q = query(collection(db, 'products'), orderBy('createdAt', 'desc'), limit(50));
      const snap = await getDocs(q);
      const firestoreProducts: Product[] = snap.docs.map((d) => ({
        ...(d.data() as Omit<Product, 'id'>),
        id: d.id,
        persistedInFirestore: true,
      }));
      setProducts(firestoreProducts.filter((p) => p.status === 'active'));
    } catch (error) {
      console.warn('Could not load products from Firestore:', error);
      setProducts([]);
    } finally {
      setProductsLoading(false);
    }
  }, []);

  const loadUserRecords = useCallback(async (user: User) => {
    const userPath = `users/${user.uid}`;
    setProfileLoading(true);
    try {
      const userRef = doc(db, 'users', user.uid);
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const newProfile: UserProfile = {
          uid: user.uid,
          email: user.email || 'user@example.com',
          displayName: user.displayName || user.email?.split('@')[0] || 'Global Shopper',
          preferredCurrency: 'USD',
          role: user.email?.toLowerCase() === ADMIN_EMAIL ? 'admin' : 'customer',
        };
        await setDoc(userRef, {
          ...newProfile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setUserProfile(newProfile);
      } else {
        setUserProfile(snap.data() as UserProfile);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, userPath);
    } finally {
      setProfileLoading(false);
    }

    // Load saved payment cards (strictly owner-only subcollection)
    const cardsPath = `users/${user.uid}/paymentMethods`;
    try {
      const cardsQ = query(collection(db, cardsPath), orderBy('createdAt', 'desc'), limit(20));
      const cardsSnap = await getDocs(cardsQ);
      setSavedCards(
        cardsSnap.docs.map((d) => ({
          ...(d.data() as Omit<SavedPaymentMethod, 'id'>),
          id: d.id,
        }))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, cardsPath);
    }

    let adminGrantExists = false;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      adminGrantExists = adminSnap.exists();
      setHasPasscodeAdminGrant(adminGrantExists);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `admins/${user.uid}`);
    }

    const userIsAdmin =
      user.emailVerified !== false &&
      (user.email?.toLowerCase() === ADMIN_EMAIL || adminGrantExists);

    if (!userIsAdmin) {
      setPayoutMethods([]);
      setVendorProfile(null);
      return;
    }

    // Load merchant receiving payout cards (strictly admin owner-only)
    const payoutPath = `users/${user.uid}/payoutMethods`;
    try {
      const payoutQ = query(collection(db, payoutPath), orderBy('createdAt', 'desc'), limit(10));
      const payoutSnap = await getDocs(payoutQ);
      setPayoutMethods(
        payoutSnap.docs.map((d) => ({
          ...(d.data() as Omit<PayoutMethod, 'id'>),
          id: d.id,
        }))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, payoutPath);
    }

    // Load admin storefront profile if configured
    try {
      const vendorSnap = await getDoc(doc(db, 'vendors', user.uid));
      if (vendorSnap.exists()) {
        setVendorProfile({
          ...(vendorSnap.data() as Omit<VendorProfile, 'id'>),
          id: vendorSnap.id,
        });
      } else {
        setVendorProfile(null);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `vendors/${user.uid}`);
    }
  }, []);

  useEffect(() => {
    void refreshProducts();
  }, [refreshProducts]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        setProfileLoading(true);
        void loadUserRecords(user).catch((err) => {
          console.error(err);
          setProfileLoading(false);
        });
      } else {
        setProfileLoading(false);
        setUserProfile(null);
        setHasPasscodeAdminGrant(false);
        setSavedCards([]);
        setPayoutMethods([]);
        setVendorProfile(null);
        setE2eeIdentity(null);
      }
    });
    return unsubscribe;
  }, [loadUserRecords]);

  // Real-time sync for passcode-granted admin document (/admins/{uid})
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const adminDocPath = `admins/${firebaseUser.uid}`;
    const unsubscribe = onSnapshot(
      doc(db, 'admins', firebaseUser.uid),
      (snap) => {
        setHasPasscodeAdminGrant(snap.exists());
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, adminDocPath);
      }
    );
    return unsubscribe;
  }, [authReady, firebaseUser]);

  const ensureE2eeIdentity = useCallback(async (): Promise<E2eeIdentity | null> => {
    if (!firebaseUser) return null;
    const identity = await syncUserChatPublicKey({
      uid: firebaseUser.uid,
      displayName:
        (isAdmin && vendorProfile?.storeName) ||
        userProfile?.displayName ||
        firebaseUser.displayName ||
        firebaseUser.email?.split('@')[0] ||
        'Meridian Member',
      isSeller: isAdmin,
      emailVerified: firebaseUser.emailVerified !== false,
    });
    if (identity) {
      setE2eeIdentity(identity);
    }
    return identity;
  }, [firebaseUser, isAdmin, vendorProfile?.storeName, userProfile?.displayName]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !isAccountVerified) return;
    void ensureE2eeIdentity().catch((err) => {
      console.warn('Could not sync E2EE chat public key:', err);
    });
  }, [authReady, firebaseUser, isAccountVerified, ensureE2eeIdentity]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      return result.user;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      let message = error instanceof Error ? error.message : 'Google Sign-In failed.';

      if (code === 'auth/unauthorized-domain') {
        message = `Sign-in is blocked on "${host}" because this domain is not yet added to Firebase Authentication → Settings → Authorized domains.`;
      } else if (code === 'auth/popup-blocked') {
        message = 'Your browser blocked the Google Sign-In popup. Please allow popups for this site and try again.';
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        message = 'Google Sign-In was cancelled before completion. Please try again.';
      } else if (code === 'auth/network-request-failed') {
        message = 'Network connection error while signing in. Please check your connection and try again.';
      }

      setAuthError(message);
      return null;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  const refreshUserWallet = useCallback(async () => {
    if (!firebaseUser) return;
    await loadUserRecords(firebaseUser);
  }, [firebaseUser, loadUserRecords]);

  const updatePreferredCurrency = useCallback(
    async (currency: CurrencyCode) => {
      if (!firebaseUser) return;
      const userPath = `users/${firebaseUser.uid}`;
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          preferredCurrency: currency,
          updatedAt: serverTimestamp(),
        });
        setUserProfile((prev) => (prev ? { ...prev, preferredCurrency: currency } : prev));
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [firebaseUser]
  );

  return (
    <FirebaseContext.Provider
      value={{
        authReady,
        profileLoading,
        firebaseUser,
        userProfile,
        isAccountVerified,
        isPrimaryOwner,
        hasPasscodeAdminGrant,
        isAdmin,
        savedCards,
        payoutMethods,
        vendorProfile,
        products,
        productsLoading,
        e2eeIdentity,
        authBusy,
        authError,
        signInWithGoogle,
        logout,
        refreshProducts,
        refreshUserWallet,
        updatePreferredCurrency,
        ensureE2eeIdentity,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useMarketplaceAuth(): AuthContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useMarketplaceAuth must be used inside FirebaseProvider');
  }
  return ctx;
}

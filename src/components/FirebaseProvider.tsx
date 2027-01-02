import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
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
import {
  auth,
  db,
  getUserDocId,
  googleProvider,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firebase';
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

  const refreshProducts = useCallback(async (retried = false) => {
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
      if (isFirestoreOfflineError(error) && !retried) {
        setTimeout(() => {
          void refreshProducts(true);
        }, 2000);
        return;
      }
      console.warn('Could not load products from Firestore:', error);
      setProducts([]);
    } finally {
      setProductsLoading(false);
    }
  }, []);

  const loadUserRecords = useCallback(async (user: User) => {
    const userDocId = getUserDocId(user);
    const userPath = `users/${userDocId}`;
    const hasLegacyUidDoc = userDocId !== user.uid;
    let legacyExists = false;
    let legacyData: Partial<UserProfile> | null = null;

    setProfileLoading(true);
    try {
      const userRef = doc(db, 'users', userDocId);
      let snap;
      try {
        snap = await getDoc(userRef);
      } catch (firstErr) {
        if (!isFirestoreOfflineError(firstErr)) throw firstErr;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        snap = await getDoc(userRef);
      }

      if (hasLegacyUidDoc) {
        try {
          const legacySnap = await getDoc(doc(db, 'users', user.uid));
          if (legacySnap.exists()) {
            legacyExists = true;
            legacyData = legacySnap.data() as Partial<UserProfile>;
          }
        } catch (legacyErr) {
          console.warn('Could not check legacy UID profile:', legacyErr);
        }
      }

      if (!snap.exists()) {
        const defaultRole: UserProfile['role'] =
          user.email?.toLowerCase() === ADMIN_EMAIL ? 'admin' : 'customer';
        const newProfile: UserProfile = {
          uid: user.uid,
          email: userDocId,
          displayName:
            (legacyData?.displayName && legacyData.displayName.trim().slice(0, 100)) ||
            user.displayName ||
            user.email?.split('@')[0] ||
            'Global Shopper',
          preferredCurrency: legacyData?.preferredCurrency || 'USD',
          role: defaultRole,
        };
        const payload: Record<string, unknown> = {
          ...newProfile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (typeof legacyData?.defaultCountry === 'string') {
          payload.defaultCountry = legacyData.defaultCountry.slice(0, 80);
          newProfile.defaultCountry = legacyData.defaultCountry.slice(0, 80);
        }
        if (typeof legacyData?.defaultCity === 'string') {
          payload.defaultCity = legacyData.defaultCity.slice(0, 80);
          newProfile.defaultCity = legacyData.defaultCity.slice(0, 80);
        }
        if (typeof legacyData?.defaultAddress === 'string') {
          payload.defaultAddress = legacyData.defaultAddress.slice(0, 240);
          newProfile.defaultAddress = legacyData.defaultAddress.slice(0, 240);
        }
        if (typeof legacyData?.defaultPostalCode === 'string') {
          payload.defaultPostalCode = legacyData.defaultPostalCode.slice(0, 24);
          newProfile.defaultPostalCode = legacyData.defaultPostalCode.slice(0, 24);
        }
        if (
          typeof legacyData?.contactNumber === 'string' &&
          legacyData.contactNumber.length >= 7 &&
          legacyData.contactNumber.length <= 24 &&
          /^\+?[0-9\s\-()]{7,24}$/.test(legacyData.contactNumber)
        ) {
          payload.contactNumber = legacyData.contactNumber;
          newProfile.contactNumber = legacyData.contactNumber;
        }
        if (typeof legacyData?.gmailVerified === 'boolean') {
          payload.gmailVerified = legacyData.gmailVerified;
          newProfile.gmailVerified = legacyData.gmailVerified;
        }
        if (
          typeof legacyData?.verifiedEmail === 'string' &&
          /^[a-zA-Z0-9._%+-]+@(gmail|googlemail)\.com$/.test(legacyData.verifiedEmail)
        ) {
          payload.verifiedEmail = legacyData.verifiedEmail;
          newProfile.verifiedEmail = legacyData.verifiedEmail;
        }
        await setDoc(userRef, payload);
        setUserProfile(newProfile);
      } else {
        setUserProfile(snap.data() as UserProfile);
      }
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        console.warn('Firestore is currently offline; will retry loading profile when reconnected.');
        return;
      }
      handleFirestoreError(error, OperationType.GET, userPath);
    } finally {
      setProfileLoading(false);
    }

    let adminGrantExists = false;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      adminGrantExists = adminSnap.exists();
      setHasPasscodeAdminGrant(adminGrantExists);
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        console.warn('Firestore offline while checking admin grant.');
        return;
      }
      handleFirestoreError(error, OperationType.GET, `admins/${user.uid}`);
    }

    const userIsAdmin =
      user.emailVerified !== false &&
      (user.email?.toLowerCase() === ADMIN_EMAIL || adminGrantExists);

    // One-time idempotent migration from legacy users/{uid} to users/{email}
    if (hasLegacyUidDoc && legacyExists && user.emailVerified !== false) {
      try {
        // Migrate paymentMethods
        const legacyCardsSnap = await getDocs(collection(db, `users/${user.uid}/paymentMethods`));
        for (const d of legacyCardsSnap.docs) {
          const targetRef = doc(db, `users/${userDocId}/paymentMethods`, d.id);
          const targetSnap = await getDoc(targetRef);
          if (!targetSnap.exists()) {
            const data = d.data();
            await setDoc(targetRef, {
              ownerId: user.uid,
              cardholderName: data.cardholderName,
              brand: data.brand,
              last4: data.last4,
              expMonth: data.expMonth,
              expYear: data.expYear,
              billingCountry: data.billingCountry,
              tokenRef: data.tokenRef,
              isDefault: Boolean(data.isDefault),
              createdAt: serverTimestamp(),
            });
          }
          await deleteDoc(d.ref);
        }

        // Migrate savedOrders
        const legacySavedSnap = await getDocs(collection(db, `users/${user.uid}/savedOrders`));
        for (const d of legacySavedSnap.docs) {
          const targetRef = doc(db, `users/${userDocId}/savedOrders`, d.id);
          const targetSnap = await getDoc(targetRef);
          if (!targetSnap.exists()) {
            const data = d.data();
            await setDoc(targetRef, {
              ownerId: user.uid,
              ownerEmail: data.ownerEmail || userDocId,
              storageLocation: data.storageLocation,
              recipientName: data.recipientName,
              shippingCountry: data.shippingCountry,
              shippingCity: data.shippingCity,
              shippingAddress: data.shippingAddress,
              shippingPostalCode: data.shippingPostalCode,
              items: data.items,
              vendorIds: data.vendorIds,
              currency: data.currency,
              subtotalUsdCents: data.subtotalUsdCents,
              shippingUsdCents: data.shippingUsdCents,
              totalUsdCents: data.totalUsdCents,
              paymentGateway: data.paymentGateway,
              paymentBrand: data.paymentBrand,
              paymentLast4: data.paymentLast4,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await deleteDoc(d.ref);
        }

        // Migrate payoutMethods (admin owner-only)
        if (userIsAdmin) {
          const legacyPayoutSnap = await getDocs(collection(db, `users/${user.uid}/payoutMethods`));
          for (const d of legacyPayoutSnap.docs) {
            const targetRef = doc(db, `users/${userDocId}/payoutMethods`, d.id);
            const targetSnap = await getDoc(targetRef);
            if (!targetSnap.exists()) {
              const data = d.data();
              await setDoc(targetRef, {
                ownerId: user.uid,
                holderName: data.holderName,
                brand: data.brand,
                last4: data.last4,
                settlementCurrency: data.settlementCurrency,
                billingCountry: data.billingCountry,
                tokenRef: data.tokenRef,
                isDefault: Boolean(data.isDefault),
                createdAt: serverTimestamp(),
              });
            }
            await deleteDoc(d.ref);
          }
        }

        // Delete legacy UID root doc so Gmail appears directly on the first page of users
        await deleteDoc(doc(db, 'users', user.uid));
      } catch (migErr) {
        console.warn('Could not finish migrating legacy UID profile to Gmail ID:', migErr);
      }
    }

    // Load saved payment cards (strictly owner-only subcollection)
    const cardsPath = `users/${userDocId}/paymentMethods`;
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
      if (isFirestoreOfflineError(error)) {
        console.warn('Firestore offline while loading saved cards.');
        return;
      }
      handleFirestoreError(error, OperationType.LIST, cardsPath);
    }

    if (!userIsAdmin) {
      setPayoutMethods([]);
      setVendorProfile(null);
      return;
    }

    // Load merchant receiving payout cards (strictly admin owner-only)
    const payoutPath = `users/${userDocId}/payoutMethods`;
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
      if (isFirestoreOfflineError(error)) {
        console.warn('Firestore offline while loading payout methods.');
        return;
      }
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
      if (isFirestoreOfflineError(error)) {
        console.warn('Firestore offline while loading vendor profile.');
        return;
      }
      handleFirestoreError(error, OperationType.GET, `vendors/${user.uid}`);
    }
  }, []);

  useEffect(() => {
    void refreshProducts();
  }, [refreshProducts]);

  // Automatically re-sync catalog and user profile when network connectivity returns
  useEffect(() => {
    const handleOnline = () => {
      void refreshProducts();
      if (firebaseUser) {
        void loadUserRecords(firebaseUser);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [firebaseUser, loadUserRecords, refreshProducts]);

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
        if (isFirestoreOfflineError(error)) {
          console.warn('Firestore offline while watching admin grant.');
          return;
        }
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
      const userDocId = getUserDocId(firebaseUser);
      const userPath = `users/${userDocId}`;
      try {
        await updateDoc(doc(db, 'users', userDocId), {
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

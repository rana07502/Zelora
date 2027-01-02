import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowRight,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Eye,
  Lock,
  Mail,
  MapPin,
  Package,
  Pencil,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Truck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  estimateGlobalShippingUsdCents,
  formatEstimatedDeliveryWindow,
  formatMoneyFromUsdCents,
  GLOBAL_DESTINATIONS,
} from '../lib/currency';
import {
  db,
  getUserDocId,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firebase';
import { generateOrderNumber, isElevenDigitOrderNumber } from '../lib/orderNumber';
import type {
  CurrencyCode,
  OrderRecord,
  OrderStatus,
  PaymentGateway,
  SavedOrder,
  ShipmentEvent,
  ShipmentRecord,
} from '../types/marketplace';
import { useMarketplaceAuth } from './FirebaseProvider';
import { PayoutSettingsPanel } from './PayoutSettingsPanel';

type OrderCategoryFilter = 'all' | 'not_placed' | 'pending' | 'transit' | 'delivered';
type DirectStage = 'not_placed' | 'dispatched' | 'in_transit' | 'delivered';
type DetailSelection = { kind: 'saved'; id: string } | { kind: 'placed'; id: string } | null;

const MILESTONE_STEPS: { key: OrderStatus; label: string }[] = [
  { key: 'order_placed', label: 'Order Placed' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'export_customs', label: 'Export Customs' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'import_customs', label: 'Import Customs' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'delivered', label: 'Delivered' },
];

const NEXT_STATUS_MAP: Partial<Record<OrderStatus, { next: OrderStatus; label: string; note: string }>> = {
  not_placed: {
    next: 'dispatched',
    label: 'Move to Dispatched',
    note: 'Packed and handed over to courier for delivery.',
  },
  order_placed: {
    next: 'dispatched',
    label: 'Mark Dispatched',
    note: 'Packed and handed over to international courier at origin hub.',
  },
  dispatched: {
    next: 'export_customs',
    label: 'Clear Export Customs',
    note: 'Cleared export customs inspection at origin airport.',
  },
  export_customs: {
    next: 'in_transit',
    label: 'Mark In Transit',
    note: 'Departed on international air cargo route.',
  },
  in_transit: {
    next: 'import_customs',
    label: 'Arrive Import Customs',
    note: 'Arrived at destination country customs facility.',
  },
  import_customs: {
    next: 'out_for_delivery',
    label: 'Out for Delivery',
    note: 'Cleared import duties and loaded onto local delivery vehicle.',
  },
  out_for_delivery: {
    next: 'delivered',
    label: 'Confirm Delivered',
    note: 'Delivered to recipient address.',
  },
};

const TRANSIT_STATUSES: OrderStatus[] = [
  'dispatched',
  'export_customs',
  'in_transit',
  'import_customs',
  'out_for_delivery',
];

const IN_TRANSIT_ONLY_STATUSES: OrderStatus[] = [
  'export_customs',
  'in_transit',
  'import_customs',
  'out_for_delivery',
];

const DIRECT_STAGES: {
  key: DirectStage;
  label: string;
  notPlacedAction: string;
  placedAction: string;
  description: string;
}[] = [
  {
    key: 'not_placed',
    label: 'Not Placed',
    notPlacedAction: 'Keep in Not Placed',
    placedAction: 'Move to Not Placed',
    description: 'Received order waiting in Not Placed until confirmed.',
  },
  {
    key: 'dispatched',
    label: 'Dispatched',
    notPlacedAction: 'Add to Dispatched',
    placedAction: 'Move to Dispatched',
    description: 'Packed and dispatched to the buyer; cancellation requests close.',
  },
  {
    key: 'in_transit',
    label: 'In Transit',
    notPlacedAction: 'Add to In Transit',
    placedAction: 'Move to In Transit',
    description: 'Active courier transit toward destination.',
  },
  {
    key: 'delivered',
    label: 'Delivered',
    notPlacedAction: 'Add to Delivered',
    placedAction: 'Move to Delivered',
    description: 'Completed and delivered to recipient address.',
  },
];

function getTimestampSeconds(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'seconds' in ts) {
    return Number((ts as { seconds: number }).seconds) || 0;
  }
  return 0;
}

function formatOrderDate(ts: unknown): string {
  const sec = getTimestampSeconds(ts);
  if (!sec) return 'Just now';
  return new Date(sec * 1000).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getOrderStatusLabel(status: OrderStatus): string {
  if (status === 'not_placed') return 'Not Placed';
  if (status === 'cancelled') return 'Cancelled';
  return MILESTONE_STEPS.find((s) => s.key === status)?.label || status;
}

function getOrderDirectBucket(status: OrderStatus): DirectStage | null {
  if (status === 'not_placed') return 'not_placed';
  if (status === 'dispatched' || status === 'order_placed') return 'dispatched';
  if (IN_TRANSIT_ONLY_STATUSES.includes(status)) return 'in_transit';
  if (status === 'delivered') return 'delivered';
  return null;
}

function isOrderDispatchedStatus(status: OrderStatus): boolean {
  return TRANSIT_STATUSES.includes(status);
}

function getBuyerProgressIndex(status: OrderStatus): number {
  if (status === 'not_placed') return 0;
  if (status === 'order_placed') return 1;
  if (TRANSIT_STATUSES.includes(status)) return 2;
  if (status === 'delivered') return 3;
  return -1;
}

function buildBuyerDispatchMessage(order: OrderRecord): string {
  const statusLabel = getOrderStatusLabel(order.status);
  const itemSummary = order.items
    .map(
      (i) => `${i.quantity}x ${i.title}${i.variationLabel ? ` (${i.variationLabel})` : ''}`
    )
    .join(', ');
  const trackingLine =
    order.trackingNumber && order.trackingNumber !== 'PENDING'
      ? `Tracking Number: ${order.trackingNumber} (${order.carrier})`
      : `Carrier: ${order.carrier} (tracking number will be added in your Orders page once issued by the courier)`;
  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const heading =
    order.status === 'delivered'
      ? `Your Brintol order #${order.id} has been delivered.`
      : isOrderDispatchedStatus(order.status)
        ? `Good news — your Brintol order #${order.id} has been dispatched (${statusLabel}).`
        : `Update on your Brintol order #${order.id}: status is now ${statusLabel}.`;

  return [
    `Hi ${order.recipientName || 'Customer'},`,
    '',
    heading,
    `Items: ${itemSummary}`,
    trackingLine,
    originUrl ? `View your order anytime: ${originUrl}` : '',
    '',
    'Questions? Reply to this email or contact WhatsApp 03190147735.',
    '— Brintol',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');
}

function buildBuyerDispatchMailto(order: OrderRecord): string {
  const statusLabel = getOrderStatusLabel(order.status);
  const subject = `Brintol Order #${order.id} — ${statusLabel}`;
  const body = buildBuyerDispatchMessage(order);
  return `mailto:${encodeURIComponent(order.buyerEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

const SEEN_DISPATCH_KEY = 'brintol_seen_dispatch_states';

function generateTrackingSuggestion(): string {
  return `MRD-${Math.floor(100000 + Math.random() * 900000)}`;
}

function formatOrderElapsedDays(ts: unknown): { days: number; label: string } {
  const sec = getTimestampSeconds(ts);
  if (!sec) {
    return { days: 0, label: 'Placed today · 2–3 day tracking window' };
  }
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  const days = Math.floor(diffSec / 86400);
  if (days < 1) {
    return { days: 0, label: 'Placed today · 2–3 day tracking window' };
  }
  if (days === 1) {
    return { days: 1, label: '1 day since order · 1–2 days left in window' };
  }
  return { days, label: `${days} days since order · Ready to send tracking` };
}

function buildInitialEventsForStage(
  targetStatus: DirectStage,
  storageLocation: string,
  paymentBrand: string,
  paymentLast4: string,
  primaryOrigin: string,
  destinationRegion: string
): ShipmentEvent[] {
  const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const events: ShipmentEvent[] = [
    {
      status: 'order_placed',
      location: 'Meridian Payment Gateway',
      note: `Placed from "${storageLocation}" via ${paymentBrand}${
        paymentLast4 ? ` (${paymentLast4})` : ''
      }.`,
      timestampIso: nowIso,
    },
  ];
  if (targetStatus === 'dispatched' || targetStatus === 'in_transit' || targetStatus === 'delivered') {
    events.push({
      status: targetStatus === 'dispatched' ? 'dispatched' : 'in_transit',
      location: primaryOrigin,
      note:
        targetStatus === 'dispatched'
          ? `Order packed and dispatched from ${primaryOrigin} toward ${destinationRegion}.`
          : `Dispatched from ${primaryOrigin} on international route toward ${destinationRegion}.`,
      timestampIso: nowIso,
    });
  }
  if (targetStatus === 'delivered') {
    events.push({
      status: 'delivered',
      location: destinationRegion,
      note: `Delivered to recipient in ${destinationRegion}.`,
      timestampIso: nowIso,
    });
  }
  return events;
}

interface OrdersViewProps {
  initialTrackingCode: string;
  initialTab?: 'placed' | 'saved';
  currency: CurrencyCode;
  onOpenVendorPayouts?: () => void;
  onBackToShop?: () => void;
}

export function OrdersView({
  initialTrackingCode,
  initialTab = 'placed',
  currency,
  onOpenVendorPayouts,
  onBackToShop,
}: OrdersViewProps) {
  const {
    authReady,
    firebaseUser,
    isPrimaryOwner,
    isAdmin,
    payoutMethods,
    savedCards,
    authBusy,
    authError,
    signInWithGoogle,
    refreshProducts,
  } = useMarketplaceAuth();

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [savedOrders, setSavedOrders] = useState<SavedOrder[]>([]);
  const [myShipments, setMyShipments] = useState<ShipmentRecord[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [statusFilter, setStatusFilter] = useState<OrderCategoryFilter>(
    initialTab === 'saved' ? 'not_placed' : 'all'
  );
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPayoutDrawer, setShowPayoutDrawer] = useState(false);

  // Order Details modal
  const [detailSelection, setDetailSelection] = useState<DetailSelection>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Owner-only tracking issuance state
  const [issuingOrderId, setIssuingOrderId] = useState<string | null>(null);
  const [draftTrackingCode, setDraftTrackingCode] = useState('');
  const [draftCarrier, setDraftCarrier] = useState('');
  const [draftTrackingEta, setDraftTrackingEta] = useState('');
  const [draftTrackingNote, setDraftTrackingNote] = useState('');
  const [sendingTracking, setSendingTracking] = useState(false);

  // Saved order inline editing / placement
  const [editingSavedId, setEditingSavedId] = useState<string | null>(null);
  const [draftStorageLocation, setDraftStorageLocation] = useState('');
  const [draftRecipient, setDraftRecipient] = useState('');
  const [draftCountry, setDraftCountry] = useState('United States');
  const [draftCity, setDraftCity] = useState('');
  const [draftAddress, setDraftAddress] = useState('');
  const [draftPostal, setDraftPostal] = useState('');
  const [draftGateway, setDraftGateway] = useState<PaymentGateway>('Card');
  const [savedOrderError, setSavedOrderError] = useState<string | null>(null);
  const [placingSavedId, setPlacingSavedId] = useState<string | null>(null);
  const [savingDraftId, setSavingDraftId] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  // Shipment lookup / detail panel
  const [trackingInput, setTrackingInput] = useState(initialTrackingCode || '');
  const [activeShipment, setActiveShipment] = useState<ShipmentRecord | null>(null);
  const [searchingShipment, setSearchingShipment] = useState(false);
  const [shipmentError, setShipmentError] = useState<string | null>(null);
  const [advancingOrderId, setAdvancingOrderId] = useState<string | null>(null);

  // Order cancel request workflow (buyer request before dispatch, admin review)
  const [cancelRequestOrderId, setCancelRequestOrderId] = useState<string | null>(null);
  const [draftCancelReason, setDraftCancelReason] = useState('');
  const [submittingCancelRequest, setSubmittingCancelRequest] = useState(false);
  const [cancelFeedbackBanner, setCancelFeedbackBanner] = useState<string | null>(null);
  const [cancelFeedbackError, setCancelFeedbackError] = useState<string | null>(null);
  const [resolvingCancelOrderId, setResolvingCancelOrderId] = useState<string | null>(null);

  // Dispatch notification helpers
  const [copiedDispatchOrderId, setCopiedDispatchOrderId] = useState<string | null>(null);
  const [lastUpdatedOrder, setLastUpdatedOrder] = useState<OrderRecord | null>(null);
  const [seenDispatchMap, setSeenDispatchMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(SEEN_DISPATCH_KEY);
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });

  // One-click remove / clear all history states
  const [removingOrderId, setRemovingOrderId] = useState<string | null>(null);
  const [clearingAllHistory, setClearingAllHistory] = useState(false);
  const [hiddenShipmentIds, setHiddenShipmentIds] = useState<string[]>([]);

  useEffect(() => {
    if (!firebaseUser || isAdmin) {
      setHiddenShipmentIds([]);
      return;
    }
    try {
      const raw = localStorage.getItem(`brintol_hidden_shipments_${firebaseUser.uid}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      setHiddenShipmentIds(
        Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
      );
    } catch {
      setHiddenShipmentIds([]);
    }
  }, [firebaseUser, isAdmin]);

  const persistHiddenShipments = useCallback(
    (next: string[]) => {
      const unique = Array.from(new Set(next));
      setHiddenShipmentIds(unique);
      if (!firebaseUser) return;
      try {
        localStorage.setItem(`brintol_hidden_shipments_${firebaseUser.uid}`, JSON.stringify(unique));
      } catch {
        // Ignore storage restrictions
      }
    },
    [firebaseUser]
  );

  const defaultPayout = payoutMethods.find((p) => p.isDefault) || payoutMethods[0] || null;

  useEffect(() => {
    if (initialTab === 'saved') {
      setStatusFilter('not_placed');
    }
  }, [initialTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDetailSelection(null);
      }
    };
    if (detailSelection) {
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }
    return undefined;
  }, [detailSelection]);

  const loadOrders = useCallback(async () => {
    if (!authReady || !firebaseUser) {
      setOrders([]);
      setSavedOrders([]);
      setMyShipments([]);
      return;
    }
    setLoadingOrders(true);
    try {
      if (!isAdmin) {
        const myOrdersQ = query(
          collection(db, 'orders'),
          where('buyerId', '==', firebaseUser.uid),
          limit(25)
        );
        const myShipmentsQ = query(
          collection(db, 'shipments'),
          where('buyerId', '==', firebaseUser.uid),
          limit(25)
        );
        const [buyerOrdersSnap, shipmentsSnap] = await Promise.all([
          getDocs(myOrdersQ),
          getDocs(myShipmentsQ),
        ]);
        const buyerOrderRows: OrderRecord[] = buyerOrdersSnap.docs.map((d) => ({
          ...(d.data() as Omit<OrderRecord, 'id'>),
          id: d.id,
        }));
        buyerOrderRows.sort(
          (a, b) =>
            (getTimestampSeconds(b.updatedAt) || getTimestampSeconds(b.createdAt)) -
            (getTimestampSeconds(a.updatedAt) || getTimestampSeconds(a.createdAt))
        );

        const rows = shipmentsSnap.docs.map((d) => d.data() as ShipmentRecord);
        rows.sort(
          (a, b) =>
            (getTimestampSeconds(b.updatedAt) || getTimestampSeconds(b.createdAt)) -
            (getTimestampSeconds(a.updatedAt) || getTimestampSeconds(a.createdAt))
        );
        setOrders(buyerOrderRows);
        setMyShipments(rows);
        setSavedOrders([]);
        return;
      }

      const savedQ = query(
        collection(db, 'users', getUserDocId(firebaseUser), 'savedOrders'),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      const ordersQ = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(50));

      const [ordersSnap, savedSnap] = await Promise.all([getDocs(ordersQ), getDocs(savedQ)]);
      setOrders(
        ordersSnap.docs.map((d) => ({
          ...(d.data() as Omit<OrderRecord, 'id'>),
          id: d.id,
        }))
      );
      setSavedOrders(
        savedSnap.docs.map((d) => ({
          ...(d.data() as Omit<SavedOrder, 'id'>),
          id: d.id,
        }))
      );
      setMyShipments([]);
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        console.warn('Orders could not be refreshed while offline.');
      } else {
        handleFirestoreError(error, OperationType.LIST, isAdmin ? 'orders' : 'shipments');
      }
    } finally {
      setLoadingOrders(false);
    }
  }, [authReady, firebaseUser, isAdmin]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  // Real-time live listener so buyers immediately see dispatch/tracking updates without refreshing
  useEffect(() => {
    if (!authReady || !firebaseUser || isAdmin) return undefined;
    const myOrdersQ = query(
      collection(db, 'orders'),
      where('buyerId', '==', firebaseUser.uid),
      limit(25)
    );
    const unsubscribe = onSnapshot(
      myOrdersQ,
      (snapshot) => {
        const rows: OrderRecord[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<OrderRecord, 'id'>),
          id: d.id,
        }));
        rows.sort(
          (a, b) =>
            (getTimestampSeconds(b.updatedAt) || getTimestampSeconds(b.createdAt)) -
            (getTimestampSeconds(a.updatedAt) || getTimestampSeconds(a.createdAt))
        );
        setOrders(rows);
        setLoadingOrders(false);
      },
      (error) => {
        if (isFirestoreOfflineError(error)) {
          console.warn('Live order updates paused while offline.');
        } else {
          handleFirestoreError(error, OperationType.LIST, 'orders');
        }
      }
    );
    return () => unsubscribe();
  }, [authReady, firebaseUser, isAdmin]);

  const handleCopyDispatchMessage = async (order: OrderRecord) => {
    try {
      await navigator.clipboard.writeText(buildBuyerDispatchMessage(order));
      setCopiedDispatchOrderId(order.id);
      window.setTimeout(() => {
        setCopiedDispatchOrderId((prev) => (prev === order.id ? null : prev));
      }, 2400);
    } catch {
      setSavedOrderError('Could not copy automatically. Use the Email Buyer button instead.');
    }
  };

  const visibleBuyerOrders = useMemo(
    () => (!isAdmin ? orders.filter((o) => !o.buyerHidden) : orders),
    [orders, isAdmin]
  );

  const visibleBuyerShipments = useMemo(
    () =>
      !isAdmin
        ? myShipments.filter(
            (ship) =>
              !hiddenShipmentIds.includes(ship.trackingNumber) &&
              !orders.some((o) => o.id === ship.orderId)
          )
        : [],
    [myShipments, hiddenShipmentIds, orders, isAdmin]
  );

  const newlyDispatchedOrders = useMemo(
    () =>
      !isAdmin
        ? visibleBuyerOrders.filter(
            (o) =>
              (isOrderDispatchedStatus(o.status) || o.status === 'delivered') &&
              seenDispatchMap[o.id] !== o.status
          )
        : [],
    [visibleBuyerOrders, isAdmin, seenDispatchMap]
  );

  const dismissDispatchAlerts = () => {
    const next: Record<string, string> = { ...seenDispatchMap };
    for (const order of visibleBuyerOrders) {
      if (isOrderDispatchedStatus(order.status) || order.status === 'delivered') {
        next[order.id] = order.status;
      }
    }
    setSeenDispatchMap(next);
    try {
      localStorage.setItem(SEEN_DISPATCH_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage restrictions
    }
  };

  const lookupShipment = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim().toUpperCase();
      if (!code) return;
      if (code === 'PENDING') {
        setActiveShipment(null);
        setShipmentError(
          'Your tracking number has not been issued yet. The store owner sends tracking numbers within 2–3 business days.'
        );
        return;
      }
      setTrackingInput(code);
      setSearchingShipment(true);
      setShipmentError(null);
      try {
        const snap = await getDoc(doc(db, 'shipments', code));
        if (snap.exists()) {
          const data = snap.data() as ShipmentRecord;
          if (!isAdmin && firebaseUser && data.buyerId !== firebaseUser.uid) {
            setActiveShipment(null);
            setShipmentError(`No parcel found for tracking reference "${code}" under your account.`);
          } else {
            setActiveShipment(data);
          }
        } else {
          setActiveShipment(null);
          setShipmentError(`No parcel found for tracking reference "${code}".`);
        }
      } catch (err) {
        console.warn('Shipment lookup warning:', err);
        setActiveShipment(null);
        setShipmentError(
          isAdmin
            ? 'Unable to locate that tracking number.'
            : `No parcel found for tracking reference "${code}" under your account.`
        );
      } finally {
        setSearchingShipment(false);
      }
    },
    [firebaseUser, isAdmin]
  );

  useEffect(() => {
    if (initialTrackingCode) {
      setTrackingInput(initialTrackingCode);
      void lookupShipment(initialTrackingCode);
    }
  }, [initialTrackingCode, lookupShipment]);

  const handleSetOrderStage = async (order: OrderRecord, targetStage: DirectStage) => {
    if (!firebaseUser || !isAdmin) return;
    setDetailError(null);
    setAdvancingOrderId(order.id);

    const stageLabel = getOrderStatusLabel(targetStage);
    const stageLocation =
      targetStage === 'delivered'
        ? `${order.shippingCity}, ${order.shippingCountry}`
        : targetStage === 'in_transit' || targetStage === 'dispatched'
          ? order.items[0]?.originHub || 'Brintol Order Desk'
          : 'Brintol Order Desk';
    const stageNote =
      targetStage === 'delivered'
        ? `Marked as Delivered to ${order.shippingCity}, ${order.shippingCountry}.`
        : targetStage === 'in_transit'
          ? `Moved to In Transit via ${order.carrier}.`
          : targetStage === 'not_placed'
            ? 'Moved back to Not Placed queue.'
            : `Packed and dispatched to ${order.shippingCity}, ${order.shippingCountry}.`;

    const newEvent: ShipmentEvent = {
      status: targetStage,
      location: stageLocation,
      note: stageNote,
      timestampIso: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    };

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.id), {
        status: targetStage,
        updatedAt: serverTimestamp(),
      });

      if (order.trackingNumber !== 'PENDING' && targetStage !== 'not_placed') {
        const shipSnap = await getDoc(doc(db, 'shipments', order.trackingNumber));
        if (shipSnap.exists()) {
          const existingEvents = (shipSnap.data().events || []) as ShipmentEvent[];
          batch.update(doc(db, 'shipments', order.trackingNumber), {
            status: targetStage,
            events: [...existingEvents, newEvent].slice(-15),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      const nowStamp = { seconds: Math.floor(Date.now() / 1000) };
      const updatedOrder: OrderRecord = { ...order, status: targetStage, updatedAt: nowStamp };
      setOrders((prev) => prev.map((o) => (o.id === order.id ? updatedOrder : o)));
      setLastUpdatedOrder(updatedOrder);
      setSavedBanner(
        order.trackingNumber === 'PENDING'
          ? `Order ${order.id} moved to ${stageLabel} (no tracking number sent yet). Notify the buyer below if ready.`
          : `Order ${order.id} updated to ${stageLabel}. Notify the buyer below if ready.`
      );
      if (order.trackingNumber !== 'PENDING' && activeShipment?.trackingNumber === order.trackingNumber) {
        await lookupShipment(order.trackingNumber);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to update order stage.';
      setDetailError(msg);
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    } finally {
      setAdvancingOrderId(null);
    }
  };

  const handleAdvanceMilestone = async (order: OrderRecord) => {
    const transition = NEXT_STATUS_MAP[order.status];
    if (!transition || !firebaseUser) return;

    setDetailError(null);
    setAdvancingOrderId(order.id);
    const batch = writeBatch(db);
    batch.update(doc(db, 'orders', order.id), {
      status: transition.next,
      updatedAt: serverTimestamp(),
    });

    const newEvent: ShipmentEvent = {
      status: transition.next,
      location:
        transition.next === 'delivered' || transition.next === 'out_for_delivery'
          ? `${order.shippingCity}, ${order.shippingCountry}`
          : order.items[0]?.originHub || 'International Transit Hub',
      note: transition.note,
      timestampIso: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
    };

    try {
      if (order.trackingNumber !== 'PENDING') {
        const shipSnap = await getDoc(doc(db, 'shipments', order.trackingNumber));
        if (shipSnap.exists()) {
          const existingEvents = (shipSnap.data().events || []) as ShipmentEvent[];
          batch.update(doc(db, 'shipments', order.trackingNumber), {
            status: transition.next,
            events: [...existingEvents, newEvent].slice(-15),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      const nowStamp = { seconds: Math.floor(Date.now() / 1000) };
      const updatedOrder: OrderRecord = { ...order, status: transition.next, updatedAt: nowStamp };
      setOrders((prev) => prev.map((o) => (o.id === order.id ? updatedOrder : o)));
      setLastUpdatedOrder(updatedOrder);
      setSavedBanner(
        `Order ${order.id} updated to ${getOrderStatusLabel(transition.next)}. Notify the buyer below if ready.`
      );
      if (order.trackingNumber !== 'PENDING' && activeShipment?.trackingNumber === order.trackingNumber) {
        await lookupShipment(order.trackingNumber);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to advance milestone.';
      setDetailError(msg);
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    } finally {
      setAdvancingOrderId(null);
    }
  };

  const openTrackingComposer = (order: OrderRecord) => {
    setDetailError(null);
    setSavedOrderError(null);
    if (issuingOrderId === order.id) {
      setIssuingOrderId(null);
      return;
    }
    setIssuingOrderId(order.id);
    setDraftTrackingCode(
      order.trackingNumber === 'PENDING' ? generateTrackingSuggestion() : order.trackingNumber
    );
    setDraftCarrier(order.carrier || 'DHL Express International');
    setDraftTrackingEta(formatEstimatedDeliveryWindow());
    setDraftTrackingNote(
      'Parcel prepared by store owner and handed over to courier with live tracking number.'
    );
  };

  const handleSendTrackingNumber = async (order: OrderRecord) => {
    if (!firebaseUser || !isPrimaryOwner) return;
    setDetailError(null);
    setSavedOrderError(null);

    const normalizedCode = draftTrackingCode.trim().toUpperCase();
    if (
      normalizedCode === 'PENDING' ||
      normalizedCode.length < 4 ||
      normalizedCode.length > 64 ||
      !/^[A-Z0-9_-]+$/.test(normalizedCode)
    ) {
      const msg =
        'Enter a valid tracking number (4–64 letters, numbers, hyphens, or underscores; cannot be PENDING).';
      setDetailError(msg);
      setSavedOrderError(msg);
      return;
    }

    const cleanCarrier = draftCarrier.trim().slice(0, 60);
    if (cleanCarrier.length < 2) {
      const msg = 'Enter a valid courier or carrier name (at least 2 characters).';
      setDetailError(msg);
      setSavedOrderError(msg);
      return;
    }

    const cleanEta = (draftTrackingEta.trim() || formatEstimatedDeliveryWindow()).slice(0, 40);
    const cleanNote = (
      draftTrackingNote.trim() ||
      `Tracking number ${normalizedCode} issued to ${order.buyerEmail} via ${cleanCarrier}.`
    ).slice(0, 200);

    const nextStatus: OrderStatus =
      order.status === 'not_placed' || order.status === 'order_placed'
        ? 'dispatched'
        : order.status;
    const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    const primaryOrigin = order.items[0]?.originHub || 'Global Studio Hub';
    const destinationRegion = `${order.shippingCity}, ${order.shippingCountry}`;
    const ownerEmail = firebaseUser.email || 'ranawasif0039@gmail.com';

    setSendingTracking(true);
    try {
      const shipRef = doc(db, 'shipments', normalizedCode);
      const existingShipSnap = await getDoc(shipRef);
      const batch = writeBatch(db);

      if (existingShipSnap.exists()) {
        const prevEvents = (existingShipSnap.data().events || []) as ShipmentEvent[];
        const nextEvents = [
          ...prevEvents,
          {
            status: nextStatus,
            location: primaryOrigin,
            note: cleanNote,
            timestampIso: nowIso,
          },
        ].slice(-15);
        batch.update(shipRef, {
          carrier: cleanCarrier,
          estimatedDelivery: cleanEta,
          status: nextStatus,
          events: nextEvents,
          updatedAt: serverTimestamp(),
        });
      } else {
        const initialEvents: ShipmentEvent[] = [
          {
            status: 'order_placed',
            location: 'Meridian Order Desk',
            note: `Order verified via ${order.paymentBrand}${order.paymentLast4 ? ` (•••• ${order.paymentLast4})` : ''}.`,
            timestampIso: nowIso,
          },
          {
            status: nextStatus,
            location: primaryOrigin,
            note: cleanNote,
            timestampIso: nowIso,
          },
        ];
        batch.set(shipRef, {
          trackingNumber: normalizedCode,
          orderId: order.id,
          buyerId: order.buyerId,
          vendorIds: order.vendorIds,
          carrier: cleanCarrier,
          originHub: primaryOrigin,
          destinationRegion,
          estimatedDelivery: cleanEta,
          status: nextStatus,
          events: initialEvents,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.update(doc(db, 'orders', order.id), {
        trackingNumber: normalizedCode,
        carrier: cleanCarrier,
        status: nextStatus,
        trackingSentAt: serverTimestamp(),
        trackingSentByEmail: ownerEmail,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      const nowTs = { seconds: Math.floor(Date.now() / 1000) };
      setOrders((prev) =>
        prev.map((row) =>
          row.id === order.id
            ? {
                ...row,
                trackingNumber: normalizedCode,
                carrier: cleanCarrier,
                status: nextStatus,
                trackingSentAt: nowTs,
                trackingSentByEmail: ownerEmail,
              }
            : row
        )
      );
      setIssuingOrderId(null);
      setSavedBanner(
        `Tracking number ${normalizedCode} sent to ${order.buyerEmail}. The buyer can now track their parcel live.`
      );
      await lookupShipment(normalizedCode);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not send tracking number.';
      setDetailError(msg);
      setSavedOrderError(msg);
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    } finally {
      setSendingTracking(false);
    }
  };

  const handleSubmitCancelRequest = async (order: OrderRecord) => {
    if (!firebaseUser) return;
    if (order.status !== 'not_placed' && order.status !== 'order_placed') {
      setCancelFeedbackError('Cancel requests can only be sent before an order is dispatched.');
      return;
    }
    setCancelFeedbackError(null);
    setCancelFeedbackBanner(null);
    const trimmedReason = draftCancelReason.trim().slice(0, 300);
    setSubmittingCancelRequest(true);
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        cancelRequestStatus: 'pending',
        cancelRequestReason: trimmedReason,
        cancelRequestedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const nowStamp = { seconds: Math.floor(Date.now() / 1000) };
      setOrders((prev) =>
        prev.map((row) =>
          row.id === order.id
            ? {
                ...row,
                cancelRequestStatus: 'pending',
                cancelRequestReason: trimmedReason,
                cancelRequestedAt: nowStamp,
                updatedAt: nowStamp,
              }
            : row
        )
      );
      setCancelRequestOrderId(null);
      setDraftCancelReason('');
      setCancelFeedbackBanner(
        `Cancel request sent for order ${order.id}. The store owner will review it shortly.`
      );
    } catch (error) {
      setCancelFeedbackError('Could not send your cancel request. Please try again.');
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    } finally {
      setSubmittingCancelRequest(false);
    }
  };

  const handleResolveCancelRequest = async (
    order: OrderRecord,
    decision: 'approved' | 'declined'
  ) => {
    if (!firebaseUser || !isAdmin) return;
    setSavedOrderError(null);
    setDetailError(null);
    setSavedBanner(null);
    setResolvingCancelOrderId(order.id);
    const resolverEmail = firebaseUser.email || 'ranawasif0039@gmail.com';
    try {
      const batch = writeBatch(db);
      const orderRef = doc(db, 'orders', order.id);
      batch.update(orderRef, {
        ...(decision === 'approved' ? { status: 'cancelled' as OrderStatus } : {}),
        cancelRequestStatus: decision,
        cancelResolvedAt: serverTimestamp(),
        cancelResolvedByEmail: resolverEmail,
        updatedAt: serverTimestamp(),
      });

      if (decision === 'approved' && order.trackingNumber !== 'PENDING') {
        const shipRef = doc(db, 'shipments', order.trackingNumber);
        const shipSnap = await getDoc(shipRef);
        if (shipSnap.exists()) {
          const existingShip = shipSnap.data() as ShipmentRecord;
          const cancelEvent: ShipmentEvent = {
            status: 'cancelled',
            location: existingShip.originHub || 'Store Operations',
            note: 'Order cancelled after approving buyer cancellation request.',
            timestampIso: new Date().toISOString(),
          };
          const nextEvents = [...(existingShip.events || []), cancelEvent].slice(-15);
          batch.update(shipRef, {
            status: 'cancelled',
            events: nextEvents,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      const nowStamp = { seconds: Math.floor(Date.now() / 1000) };
      setOrders((prev) =>
        prev.map((row) =>
          row.id === order.id
            ? {
                ...row,
                ...(decision === 'approved' ? { status: 'cancelled' as OrderStatus } : {}),
                cancelRequestStatus: decision,
                cancelResolvedAt: nowStamp,
                cancelResolvedByEmail: resolverEmail,
                updatedAt: nowStamp,
              }
            : row
        )
      );
      setSavedBanner(
        decision === 'approved'
          ? `Cancel request approved. Order ${order.id} has been marked as cancelled.`
          : `Cancel request declined for order ${order.id}. The order remains ${getOrderStatusLabel(order.status)}.`
      );
    } catch (error) {
      const msg = 'Could not update the cancel request. Please try again.';
      setSavedOrderError(msg);
      setDetailError(msg);
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    } finally {
      setResolvingCancelOrderId(null);
    }
  };

  const handleBuyerRemoveOrder = async (order: OrderRecord) => {
    if (!firebaseUser || isAdmin) return;
    setCancelFeedbackError(null);
    setCancelFeedbackBanner(null);
    setRemovingOrderId(order.id);
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        buyerHidden: true,
        updatedAt: serverTimestamp(),
      });
      setOrders((prev) =>
        prev.map((row) => (row.id === order.id ? { ...row, buyerHidden: true } : row))
      );
      if (cancelRequestOrderId === order.id) {
        setCancelRequestOrderId(null);
        setDraftCancelReason('');
      }
      if (
        activeShipment &&
        (activeShipment.orderId === order.id ||
          (order.trackingNumber !== 'PENDING' &&
            activeShipment.trackingNumber === order.trackingNumber))
      ) {
        setActiveShipment(null);
      }
      setCancelFeedbackBanner(`Order #${order.id} removed from your history.`);
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        setCancelFeedbackError('You appear to be offline. Please reconnect and try again.');
      } else {
        setCancelFeedbackError('Could not remove this order from your history. Please try again.');
        handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
      }
    } finally {
      setRemovingOrderId(null);
    }
  };

  const handleBuyerRemoveShipment = (trackingNumber: string) => {
    persistHiddenShipments([...hiddenShipmentIds, trackingNumber]);
    if (activeShipment?.trackingNumber === trackingNumber) {
      setActiveShipment(null);
    }
    setCancelFeedbackBanner(`Shipment ${trackingNumber} removed from your history.`);
  };

  const handleBuyerClearAllHistory = async () => {
    if (!firebaseUser || isAdmin) return;
    const targetOrders = visibleBuyerOrders;
    const targetShipmentIds = myShipments.map((s) => s.trackingNumber);
    if (targetOrders.length === 0 && visibleBuyerShipments.length === 0) return;

    setCancelFeedbackError(null);
    setCancelFeedbackBanner(null);
    setClearingAllHistory(true);
    try {
      const CHUNK_SIZE = 300;
      for (let i = 0; i < targetOrders.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        for (const order of targetOrders.slice(i, i + CHUNK_SIZE)) {
          batch.update(doc(db, 'orders', order.id), {
            buyerHidden: true,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      const hiddenIdSet = new Set(targetOrders.map((o) => o.id));
      setOrders((prev) =>
        prev.map((row) => (hiddenIdSet.has(row.id) ? { ...row, buyerHidden: true } : row))
      );
      if (targetShipmentIds.length > 0) {
        persistHiddenShipments([...hiddenShipmentIds, ...targetShipmentIds]);
      }
      setCancelRequestOrderId(null);
      setDraftCancelReason('');
      setActiveShipment(null);
      setCancelFeedbackBanner('All order history cleared from your view.');
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        setCancelFeedbackError('You appear to be offline. Please reconnect and try again.');
      } else {
        setCancelFeedbackError('Could not clear all order history. Please try again.');
        handleFirestoreError(error, OperationType.UPDATE, 'orders');
      }
    } finally {
      setClearingAllHistory(false);
    }
  };

  const handleOwnerRemoveOrder = async (order: OrderRecord) => {
    if (!firebaseUser || !isAdmin) return;
    setSavedOrderError(null);
    setDetailError(null);
    setSavedBanner(null);
    setRemovingOrderId(order.id);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'orders', order.id));
      if (order.trackingNumber && order.trackingNumber !== 'PENDING') {
        batch.delete(doc(db, 'shipments', order.trackingNumber));
      }
      await batch.commit();
      setOrders((prev) => prev.filter((row) => row.id !== order.id));
      if (detailSelection?.kind === 'placed' && detailSelection.id === order.id) {
        setDetailSelection(null);
      }
      if (
        activeShipment &&
        (activeShipment.orderId === order.id ||
          (order.trackingNumber !== 'PENDING' &&
            activeShipment.trackingNumber === order.trackingNumber))
      ) {
        setActiveShipment(null);
      }
      if (lastUpdatedOrder?.id === order.id) {
        setLastUpdatedOrder(null);
      }
      setSavedBanner(`Order #${order.id} permanently removed.`);
    } catch (error) {
      const msg = isFirestoreOfflineError(error)
        ? 'You appear to be offline. Please reconnect and try again.'
        : 'Could not remove this order. Please try again.';
      setSavedOrderError(msg);
      setDetailError(msg);
      if (!isFirestoreOfflineError(error)) {
        handleFirestoreError(error, OperationType.DELETE, `orders/${order.id}`);
      }
    } finally {
      setRemovingOrderId(null);
    }
  };

  const handleOwnerClearAllOrders = async () => {
    if (!firebaseUser || !isAdmin) return;
    setSavedOrderError(null);
    setDetailError(null);
    setSavedBanner(null);
    setClearingAllHistory(true);
    try {
      const userDocId = getUserDocId(firebaseUser);
      const [allOrdersSnap, allSavedSnap, allShipmentsSnap] = await Promise.all([
        getDocs(query(collection(db, 'orders'), limit(200))),
        getDocs(query(collection(db, 'users', userDocId, 'savedOrders'), limit(200))),
        getDocs(query(collection(db, 'shipments'), limit(200))),
      ]);

      const refsToDelete = new Map<string, ReturnType<typeof doc>>();
      for (const d of allOrdersSnap.docs) {
        const data = d.data() as Partial<OrderRecord>;
        refsToDelete.set(`orders/${d.id}`, doc(db, 'orders', d.id));
        if (data.trackingNumber && data.trackingNumber !== 'PENDING') {
          refsToDelete.set(
            `shipments/${data.trackingNumber}`,
            doc(db, 'shipments', data.trackingNumber)
          );
        }
      }
      for (const o of orders) {
        refsToDelete.set(`orders/${o.id}`, doc(db, 'orders', o.id));
        if (o.trackingNumber && o.trackingNumber !== 'PENDING') {
          refsToDelete.set(`shipments/${o.trackingNumber}`, doc(db, 'shipments', o.trackingNumber));
        }
      }
      for (const d of allSavedSnap.docs) {
        refsToDelete.set(
          `users/${userDocId}/savedOrders/${d.id}`,
          doc(db, 'users', userDocId, 'savedOrders', d.id)
        );
      }
      for (const s of savedOrders) {
        refsToDelete.set(
          `users/${userDocId}/savedOrders/${s.id}`,
          doc(db, 'users', userDocId, 'savedOrders', s.id)
        );
      }
      for (const d of allShipmentsSnap.docs) {
        refsToDelete.set(`shipments/${d.id}`, doc(db, 'shipments', d.id));
      }

      const refs = Array.from(refsToDelete.values());
      const CHUNK_SIZE = 300;
      for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        for (const ref of refs.slice(i, i + CHUNK_SIZE)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      setOrders([]);
      setSavedOrders([]);
      setDetailSelection(null);
      setActiveShipment(null);
      setLastUpdatedOrder(null);
      setSavedBanner('All order history permanently cleared.');
    } catch (error) {
      const msg = isFirestoreOfflineError(error)
        ? 'You appear to be offline. Please reconnect and try again.'
        : 'Could not clear all order history. Please try again.';
      setSavedOrderError(msg);
      if (!isFirestoreOfflineError(error)) {
        handleFirestoreError(error, OperationType.DELETE, 'orders');
      }
    } finally {
      setClearingAllHistory(false);
    }
  };

  const populateSavedDraft = (saved: SavedOrder) => {
    setDraftStorageLocation(saved.storageLocation);
    setDraftRecipient(saved.recipientName || firebaseUser?.displayName || '');
    setDraftCountry(saved.shippingCountry || 'United States');
    setDraftCity(saved.shippingCity || '');
    setDraftAddress(saved.shippingAddress || '');
    setDraftPostal(saved.shippingPostalCode || '');
    setDraftGateway(saved.paymentGateway || 'Card');
  };

  const openEditSavedOrder = (saved: SavedOrder) => {
    setSavedOrderError(null);
    setDetailError(null);
    if (editingSavedId === saved.id) {
      setEditingSavedId(null);
      return;
    }
    setEditingSavedId(saved.id);
    populateSavedDraft(saved);
  };

  const openOrderDetails = (selection: NonNullable<DetailSelection>) => {
    setDetailError(null);
    setSavedOrderError(null);
    setDetailSelection(selection);
    if (selection.kind === 'saved') {
      const found = savedOrders.find((s) => s.id === selection.id);
      if (found) {
        const incomplete =
          found.recipientName.trim().length < 2 ||
          found.shippingCity.trim().length < 2 ||
          found.shippingAddress.trim().length < 4 ||
          found.shippingPostalCode.trim().length < 2;
        if (incomplete) {
          setEditingSavedId(found.id);
          populateSavedDraft(found);
        } else {
          setEditingSavedId(null);
        }
      }
    } else {
      setEditingSavedId(null);
    }
  };

  const getPaymentDisplay = (gw: PaymentGateway, existing?: SavedOrder) => {
    if (gw === 'GooglePay') return { brand: 'Google Pay', last4: 'GPAY' };
    if (gw === 'ApplePay') return { brand: 'Apple Pay', last4: 'APAY' };
    if (gw === 'BankWire') return { brand: 'SWIFT Wire', last4: 'WIRE' };
    const defaultCard = savedCards.find((c) => c.isDefault) || savedCards[0];
    return {
      brand:
        existing?.paymentBrand &&
        existing.paymentBrand !== 'Google Pay' &&
        existing.paymentBrand !== 'Apple Pay' &&
        existing.paymentBrand !== 'SWIFT Wire'
          ? existing.paymentBrand
          : defaultCard?.brand || 'Card',
      last4:
        existing?.paymentLast4 &&
        existing.paymentLast4 !== 'GPAY' &&
        existing.paymentLast4 !== 'APAY' &&
        existing.paymentLast4 !== 'WIRE'
          ? existing.paymentLast4
          : defaultCard?.last4 || '0000',
    };
  };

  const handleSaveDraftChanges = async (saved: SavedOrder) => {
    if (!firebaseUser) return;
    setSavedOrderError(null);
    setDetailError(null);
    const loc = draftStorageLocation.trim().slice(0, 80) || 'Main Hold';
    const shippingPreview = estimateGlobalShippingUsdCents(
      draftCountry,
      Math.max(1, saved.items.reduce((s, i) => s + i.quantity, 0)),
      saved.subtotalUsdCents
    );
    const nextShippingCents =
      draftCountry === saved.shippingCountry ? saved.shippingUsdCents : shippingPreview.shippingUsdCents;
    const nextTotalCents = saved.subtotalUsdCents + nextShippingCents;
    const pay = getPaymentDisplay(draftGateway, saved);

    setSavingDraftId(saved.id);
    try {
      await updateDoc(doc(db, 'users', getUserDocId(firebaseUser), 'savedOrders', saved.id), {
        storageLocation: loc,
        recipientName: draftRecipient.trim().slice(0, 100),
        shippingCountry: draftCountry,
        shippingCity: draftCity.trim().slice(0, 80),
        shippingAddress: draftAddress.trim().slice(0, 240),
        shippingPostalCode: draftPostal.trim().slice(0, 24),
        paymentGateway: draftGateway,
        paymentBrand: pay.brand,
        paymentLast4: pay.last4,
        shippingUsdCents: nextShippingCents,
        totalUsdCents: nextTotalCents,
        updatedAt: serverTimestamp(),
      });
      setSavedOrders((prev) =>
        prev.map((row) =>
          row.id === saved.id
            ? {
                ...row,
                storageLocation: loc,
                recipientName: draftRecipient.trim().slice(0, 100),
                shippingCountry: draftCountry,
                shippingCity: draftCity.trim().slice(0, 80),
                shippingAddress: draftAddress.trim().slice(0, 240),
                shippingPostalCode: draftPostal.trim().slice(0, 24),
                paymentGateway: draftGateway,
                paymentBrand: pay.brand,
                paymentLast4: pay.last4,
                shippingUsdCents: nextShippingCents,
                totalUsdCents: nextTotalCents,
              }
            : row
        )
      );
      setEditingSavedId(null);
      setSavedBanner(`Updated stored order ${saved.id} in "${loc}".`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to save order details.';
      setSavedOrderError(msg);
      setDetailError(msg);
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `users/${getUserDocId(firebaseUser)}/savedOrders/${saved.id}`
      );
    } finally {
      setSavingDraftId(null);
    }
  };

  const handleDeleteSavedOrder = async (saved: SavedOrder) => {
    if (!firebaseUser) return;
    setSavedOrderError(null);
    setDetailError(null);
    try {
      await deleteDoc(doc(db, 'users', getUserDocId(firebaseUser), 'savedOrders', saved.id));
      setSavedOrders((prev) => prev.filter((o) => o.id !== saved.id));
      if (editingSavedId === saved.id) setEditingSavedId(null);
      if (detailSelection?.kind === 'saved' && detailSelection.id === saved.id) {
        setDetailSelection(null);
      }
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.DELETE,
        `users/${getUserDocId(firebaseUser)}/savedOrders/${saved.id}`
      );
    }
  };

  const handlePlaceSavedOrder = async (
    saved: SavedOrder,
    targetStage: DirectStage = 'not_placed'
  ) => {
    if (!firebaseUser) return;
    const effectiveStage: DirectStage = isPrimaryOwner ? targetStage : 'not_placed';
    const issueTrackingNow = false;
    setSavedOrderError(null);
    setDetailError(null);
    setSavedBanner(null);

    const isEditingThis = editingSavedId === saved.id;
    const recipientName = (isEditingThis ? draftRecipient : saved.recipientName).trim();
    const shippingCountry = isEditingThis ? draftCountry : saved.shippingCountry;
    const shippingCity = (isEditingThis ? draftCity : saved.shippingCity).trim();
    const shippingAddress = (isEditingThis ? draftAddress : saved.shippingAddress).trim();
    const shippingPostalCode = (isEditingThis ? draftPostal : saved.shippingPostalCode).trim();
    const gatewayToUse = isEditingThis ? draftGateway : saved.paymentGateway;

    if (
      recipientName.length < 2 ||
      shippingCity.length < 2 ||
      shippingAddress.length < 4 ||
      shippingPostalCode.length < 2
    ) {
      if (!isEditingThis) {
        setEditingSavedId(saved.id);
        populateSavedDraft(saved);
      }
      const msg =
        'Please complete the recipient name, city, street address, and postal code before moving this order.';
      setSavedOrderError(msg);
      setDetailError(msg);
      return;
    }

    setPlacingSavedId(saved.id);
    const existingOrderIds = new Set(orders.map((o) => o.id));
    const orderId =
      isElevenDigitOrderNumber(saved.id) && !existingOrderIds.has(saved.id)
        ? saved.id
        : generateOrderNumber(existingOrderIds);
    const trackingNumber = issueTrackingNow ? generateTrackingSuggestion() : 'PENDING';
    const shippingEstimate = estimateGlobalShippingUsdCents(
      shippingCountry,
      Math.max(1, saved.items.reduce((sum, i) => sum + i.quantity, 0)),
      saved.subtotalUsdCents
    );
    const shippingUsdCents =
      shippingCountry === saved.shippingCountry ? saved.shippingUsdCents : shippingEstimate.shippingUsdCents;
    const totalUsdCents = saved.subtotalUsdCents + shippingUsdCents;
    const pay = getPaymentDisplay(gatewayToUse, saved);
    const primaryOrigin = saved.items[0]?.originHub || 'Global Studio Hub';
    const destinationRegion = `${shippingCity.slice(0, 80)}, ${shippingCountry}`;
    const etaDate = formatEstimatedDeliveryWindow();

    try {
      const batch = writeBatch(db);
      const newOrderPayload = {
        buyerId: firebaseUser.uid,
        buyerEmail: firebaseUser.email || saved.ownerEmail || 'buyer@gmail.com',
        recipientName: recipientName.slice(0, 100),
        shippingCountry,
        shippingCity: shippingCity.slice(0, 80),
        shippingAddress: shippingAddress.slice(0, 240),
        shippingPostalCode: shippingPostalCode.slice(0, 24),
        items: saved.items,
        vendorIds: saved.vendorIds,
        currency: saved.currency,
        subtotalUsdCents: saved.subtotalUsdCents,
        shippingUsdCents,
        totalUsdCents,
        paymentGateway: gatewayToUse,
        paymentBrand: pay.brand,
        paymentLast4: pay.last4 || '0000',
        trackingNumber,
        carrier: shippingEstimate.carrier,
        status: effectiveStage,
        ...(issueTrackingNow
          ? {
              trackingSentByEmail: firebaseUser.email || 'ranawasif0039@gmail.com',
            }
          : {}),
      };
      batch.set(doc(db, 'orders', orderId), {
        ...newOrderPayload,
        ...(issueTrackingNow ? { trackingSentAt: serverTimestamp() } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (issueTrackingNow) {
        batch.set(doc(db, 'shipments', trackingNumber), {
          trackingNumber,
          orderId,
          buyerId: firebaseUser.uid,
          vendorIds: saved.vendorIds,
          carrier: shippingEstimate.carrier,
          originHub: primaryOrigin,
          destinationRegion,
          estimatedDelivery: etaDate,
          status: effectiveStage,
          events: buildInitialEventsForStage(
            effectiveStage,
            saved.storageLocation,
            pay.brand,
            pay.last4,
            primaryOrigin,
            destinationRegion
          ),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Read current live stock before adding batch decrements so stale saved orders never fail rules
      for (const item of saved.items) {
        if (item.variationId) {
          const varRef = doc(db, 'products', item.productId, 'variations', item.variationId);
          const varSnap = await getDoc(varRef);
          if (varSnap.exists()) {
            const curStock = Number(varSnap.data().stock) || 0;
            const nextStock = Math.max(0, curStock - item.quantity);
            if (nextStock < curStock) {
              batch.update(varRef, { stock: nextStock, updatedAt: serverTimestamp() });
            }
          }
        } else {
          const prodRef = doc(db, 'products', item.productId);
          const prodSnap = await getDoc(prodRef);
          if (prodSnap.exists()) {
            const curStock = Number(prodSnap.data().stock) || 0;
            const nextStock = Math.max(0, curStock - item.quantity);
            if (nextStock < curStock) {
              batch.update(prodRef, { stock: nextStock, updatedAt: serverTimestamp() });
            }
          }
        }
      }

      batch.delete(doc(db, 'users', getUserDocId(firebaseUser), 'savedOrders', saved.id));
      await batch.commit();

      const optimisticOrder: OrderRecord = {
        ...newOrderPayload,
        id: orderId,
        ...(issueTrackingNow ? { trackingSentAt: { seconds: Math.floor(Date.now() / 1000) } } : {}),
        createdAt: { seconds: Math.floor(Date.now() / 1000) },
      };

      setSavedOrders((prev) => prev.filter((o) => o.id !== saved.id));
      setOrders((prev) => [optimisticOrder, ...prev.filter((o) => o.id !== orderId)]);
      setEditingSavedId(null);

      const stageLabel = getOrderStatusLabel(effectiveStage);
      setSavedBanner(
        issueTrackingNow
          ? `Order ${orderId} added to ${stageLabel} from "${saved.storageLocation}" (${trackingNumber}).`
          : `Order ${orderId} placed from "${saved.storageLocation}". Tracking stays PENDING until the store owner sends it.`
      );

      if (detailSelection?.kind === 'saved' && detailSelection.id === saved.id) {
        setDetailSelection({ kind: 'placed', id: orderId });
      }
      setStatusFilter(
        effectiveStage === 'not_placed'
          ? 'not_placed'
          : effectiveStage === 'dispatched'
            ? 'pending'
            : effectiveStage === 'in_transit'
              ? 'transit'
              : 'delivered'
      );

      await Promise.all([
        loadOrders(),
        refreshProducts(),
        ...(issueTrackingNow ? [lookupShipment(trackingNumber)] : []),
      ]);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
      } catch {
        // Logged with context
      }
      const msg = error instanceof Error ? error.message : 'Unable to place saved order right now.';
      setSavedOrderError(msg);
      setDetailError(msg);
    } finally {
      setPlacingSavedId(null);
    }
  };

  const savedLocations = useMemo(
    () => Array.from(new Set(savedOrders.map((s) => s.storageLocation))),
    [savedOrders]
  );

  const filteredSavedOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return savedOrders.filter((s) => {
      const matchesLocation =
        statusFilter === 'not_placed' ? locationFilter === 'all' || s.storageLocation === locationFilter : true;
      const matchesSearch =
        !q ||
        s.id.toLowerCase().includes(q) ||
        s.storageLocation.toLowerCase().includes(q) ||
        s.recipientName.toLowerCase().includes(q) ||
        s.shippingCountry.toLowerCase().includes(q) ||
        s.shippingCity.toLowerCase().includes(q) ||
        s.items.some((i) => i.title.toLowerCase().includes(q));
      return matchesLocation && matchesSearch;
    });
  }, [savedOrders, statusFilter, locationFilter, searchQuery]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      const matchesTab =
        statusFilter === 'all' ||
        (statusFilter === 'not_placed' && o.status === 'not_placed') ||
        (statusFilter === 'pending' &&
          (o.status === 'dispatched' || o.status === 'order_placed')) ||
        (statusFilter === 'transit' && IN_TRANSIT_ONLY_STATUSES.includes(o.status)) ||
        (statusFilter === 'delivered' && o.status === 'delivered');

      const matchesSearch =
        !q ||
        o.id.toLowerCase().includes(q) ||
        o.trackingNumber.toLowerCase().includes(q) ||
        o.recipientName.toLowerCase().includes(q) ||
        o.buyerEmail.toLowerCase().includes(q) ||
        o.shippingCountry.toLowerCase().includes(q) ||
        o.shippingCity.toLowerCase().includes(q) ||
        o.items.some((i) => i.title.toLowerCase().includes(q));

      return matchesTab && matchesSearch;
    });
  }, [orders, statusFilter, searchQuery]);

  const totalVolumeUsdCents = useMemo(
    () => orders.reduce((sum, o) => sum + (o.status !== 'cancelled' ? o.totalUsdCents : 0), 0),
    [orders]
  );

  const notPlacedIncomingCount = useMemo(
    () => orders.filter((o) => o.status === 'not_placed').length,
    [orders]
  );

  const totalNotPlacedCount = savedOrders.length + notPlacedIncomingCount;

  const awaitingDispatchCount = useMemo(
    () => orders.filter((o) => o.status === 'dispatched' || o.status === 'order_placed').length,
    [orders]
  );

  const inTransitCount = useMemo(
    () => orders.filter((o) => IN_TRANSIT_ONLY_STATUSES.includes(o.status)).length,
    [orders]
  );

  const deliveredCount = useMemo(
    () => orders.filter((o) => o.status === 'delivered').length,
    [orders]
  );

  const pendingCancelCount = useMemo(
    () => orders.filter((o) => o.cancelRequestStatus === 'pending').length,
    [orders]
  );

  const detailSavedOrder = useMemo(
    () =>
      detailSelection?.kind === 'saved'
        ? savedOrders.find((s) => s.id === detailSelection.id) || null
        : null,
    [detailSelection, savedOrders]
  );

  const detailPlacedOrder = useMemo(
    () =>
      detailSelection?.kind === 'placed'
        ? orders.find((o) => o.id === detailSelection.id) || null
        : null,
    [detailSelection, orders]
  );

  const showSavedSection = statusFilter === 'all' || statusFilter === 'not_placed';
  const showPlacedSection = statusFilter !== 'not_placed' || filteredOrders.length > 0;

  const activeStepIndex = activeShipment
    ? MILESTONE_STEPS.findIndex((s) => s.key === activeShipment.status)
    : -1;

  const renderSavedOrderCard = (saved: SavedOrder) => {
    const isEditing = editingSavedId === saved.id && !detailSelection;
    const hasCompleteAddress =
      saved.recipientName.trim().length >= 2 &&
      saved.shippingCity.trim().length >= 2 &&
      saved.shippingAddress.trim().length >= 4 &&
      saved.shippingPostalCode.trim().length >= 2;

    return (
      <article
        key={saved.id}
        className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl p-6 space-y-5 shadow-[0_18px_40px_-15px_rgba(0,0,0,0.45)]"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#DFD3C3]">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono-data font-semibold text-[#231108]">{saved.id}</span>
              <span className="text-[#7A6252]">·</span>
              <span className="font-medium text-[#B85312]">Not Placed</span>
              <span className="text-[#7A6252]">·</span>
              <span className="text-[#4A3527]">Location: {saved.storageLocation}</span>
              <span className="text-[#7A6252]">·</span>
              <span className="text-[#624B3B]">{formatOrderDate(saved.createdAt)}</span>
            </div>
            <h3 className="mt-1.5 text-lg font-semibold text-[#231108]">
              {saved.recipientName || 'Recipient details pending'}
            </h3>
          </div>

          <div className="text-left md:text-right">
            <p className="text-lg font-mono-data font-semibold text-[#231108]">
              {formatMoneyFromUsdCents(saved.totalUsdCents, currency)}
            </p>
            <p className="text-xs text-[#624B3B] font-mono-data">
              Not Placed · USD {formatMoneyFromUsdCents(saved.totalUsdCents, 'USD')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
          <div>
            <p className="text-xs uppercase tracking-[0.1em] text-[#624B3B] mb-2">Queued Items</p>
            <ul className="space-y-1.5">
              {saved.items.map((item, idx) => (
                <li
                  key={`${item.productId}-${idx}`}
                  className="flex items-baseline justify-between gap-2 text-xs text-[#231108]"
                >
                  <span>
                    <strong className="tabular-nums">{item.quantity}×</strong> {item.title}
                    {item.variationLabel && (
                      <span className="text-[#B85312]"> ({item.variationLabel})</span>
                    )}
                  </span>
                  <span className="font-mono-data text-[#624B3B] shrink-0">
                    {formatMoneyFromUsdCents(item.unitPriceUsdCents * item.quantity, currency)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-xs uppercase tracking-[0.1em] text-[#624B3B] mb-2">
              Delivery Destination
            </p>
            {hasCompleteAddress ? (
              <p className="text-xs text-[#231108] leading-relaxed">
                {saved.shippingAddress}
                <br />
                {saved.shippingCity}, {saved.shippingPostalCode}
                <br />
                <span className="font-medium text-[#B85312]">{saved.shippingCountry}</span>
              </p>
            ) : (
              <p className="text-xs text-[#624B3B]">
                Destination country:{' '}
                <strong className="text-[#231108]">{saved.shippingCountry}</strong>. Open Order
                Details or Edit Address before moving to Dispatched.
              </p>
            )}
          </div>

          <div>
            <p className="text-xs uppercase tracking-[0.1em] text-[#624B3B] mb-2">
              Stage & Payment
            </p>
            <p className="text-xs text-[#231108] flex items-center gap-1.5">
              <CreditCard className="w-3.5 h-3.5 text-[#B85312]" />
              <span>
                {saved.paymentBrand}
                {saved.paymentLast4 ? ` •••• ${saved.paymentLast4}` : ''}
              </span>
            </p>
            <p className="mt-1 text-xs text-[#624B3B]">
              Not Placed · Not In Transit · Not Delivered
            </p>
          </div>
        </div>

        {isEditing && (
          <div className="p-4 bg-[#F5EFE6] border border-[#DFD3C3] rounded-2xl space-y-3">
            <p className="text-xs font-medium text-[#B85312]">
              Edit Storage Location & Delivery Details
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#624B3B] mb-1">Storage Location</label>
                <input
                  type="text"
                  maxLength={80}
                  value={draftStorageLocation}
                  onChange={(e) => setDraftStorageLocation(e.target.value)}
                  className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#624B3B] mb-1">Payment Method</label>
                <select
                  value={draftGateway}
                  onChange={(e) => setDraftGateway(e.target.value as PaymentGateway)}
                  className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                >
                  <option value="Card" className="bg-[#FFFDF9]">Card</option>
                  <option value="GooglePay" className="bg-[#FFFDF9]">Google Pay</option>
                  <option value="ApplePay" className="bg-[#FFFDF9]">Apple Pay</option>
                  <option value="BankWire" className="bg-[#FFFDF9]">Bank Wire</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#624B3B] mb-1">Recipient Full Name</label>
                <input
                  type="text"
                  value={draftRecipient}
                  onChange={(e) => setDraftRecipient(e.target.value)}
                  placeholder="Recipient name"
                  className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#624B3B] mb-1">Destination Country</label>
                <select
                  value={draftCountry}
                  onChange={(e) => setDraftCountry(e.target.value)}
                  className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                >
                  {GLOBAL_DESTINATIONS.map((d) => (
                    <option key={d.name} value={d.name} className="bg-[#FFFDF9]">
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#624B3B] mb-1">City / Province</label>
                <input
                  type="text"
                  value={draftCity}
                  onChange={(e) => setDraftCity(e.target.value)}
                  placeholder="City"
                  className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#624B3B] mb-1">Postal / ZIP Code</label>
                <input
                  type="text"
                  value={draftPostal}
                  onChange={(e) => setDraftPostal(e.target.value)}
                  placeholder="Postal code"
                  className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-[#624B3B] mb-1">Street Address</label>
                <input
                  type="text"
                  value={draftAddress}
                  onChange={(e) => setDraftAddress(e.target.value)}
                  placeholder="Street, apartment, or suite number"
                  className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingSavedId(null)}
                className="px-3.5 py-2 text-xs text-[#624B3B] hover:text-[#231108] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingDraftId === saved.id}
                onClick={() => void handleSaveDraftChanges(saved)}
                className="px-4 py-2 min-h-[36px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-lg cursor-pointer"
              >
                {savingDraftId === saved.id ? 'Saving...' : 'Save Updates'}
              </button>
            </div>
          </div>
        )}

        <div className="pt-4 border-t border-[#DFD3C3] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openOrderDetails({ kind: 'saved', id: saved.id })}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-xl cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-[#B85312]" />
              <span>Order Details</span>
            </button>
            <button
              type="button"
              onClick={() => openEditSavedOrder(saved)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-xl cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-[#B85312]" />
              <span>{isEditing ? 'Close Editor' : 'Edit Address'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteSavedOrder(saved)}
              className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center bg-[#F5EFE6] border border-[#DFD3C3] text-[#624B3B] hover:text-[#A0460E] rounded-xl cursor-pointer"
              aria-label={`Delete saved order ${saved.id}`}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={placingSavedId === saved.id}
            onClick={() => void handlePlaceSavedOrder(saved, isPrimaryOwner ? 'dispatched' : 'not_placed')}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 min-h-[42px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 cursor-pointer"
          >
            <span>{placingSavedId === saved.id ? 'Placing Order...' : 'Place Order Now'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </article>
    );
  };

  return (
    <section className="max-w-7xl mx-auto px-5 sm:px-6 py-12 space-y-10">
      {/* Header & Tracking Search */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-[#DFD3C3]">
        <div>
          <p className="text-xs tracking-[0.14em] uppercase text-[#B85312]">
            {isAdmin ? 'Platform Order Ledger · All Customer Orders' : 'Live Parcel Tracking'}
          </p>
          <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#231108]">
            {isAdmin ? 'Customer Orders & Global Logistics' : 'Track Your Parcel'}
          </h1>
          <p className="mt-2 text-sm text-[#624B3B] max-w-2xl">
            {isAdmin
              ? 'Review stored unplaced orders and active worldwide deliveries, inspect order details, and move orders into Dispatched, In Transit, or Delivered.'
              : 'Enter your parcel tracking number to follow customs and courier milestones, or pick one of your parcels below.'}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void lookupShipment(trackingInput);
          }}
          className="flex items-center gap-2 w-full lg:w-auto"
        >
          <div className="relative flex-1 lg:w-72">
            <Search className="w-4 h-4 text-[#624B3B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={trackingInput}
              onChange={(e) => setTrackingInput(e.target.value)}
              placeholder="Track parcel (e.g. MRD-123456)"
              className="w-full pl-9 pr-3 py-2.5 min-h-[44px] text-sm font-mono-data text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
            />
          </div>
          <button
            type="submit"
            disabled={searchingShipment}
            className="px-5 py-2.5 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            {searchingShipment ? 'Locating...' : 'Track'}
          </button>
        </form>
      </div>

      {/* Live Shipment Detail Panel */}
      {shipmentError && (
        <div className="p-4 bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl text-sm text-[#624B3B]">
          {shipmentError}
        </div>
      )}

      {activeShipment && (
        <div className="bg-[#FFFDF9] border border-[#B85312]/45 rounded-3xl p-6 md:p-8 space-y-6 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.6)]">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#DFD3C3]">
            <div>
              <p className="text-xs uppercase tracking-[0.12em] text-[#B85312]">
                Live Shipment Tracking
              </p>
              <h2 className="mt-1 text-2xl font-mono-data font-semibold text-[#231108]">
                {activeShipment.trackingNumber}
              </h2>
              <p className="mt-1 text-xs text-[#624B3B]">
                {activeShipment.carrier} · {activeShipment.originHub} →{' '}
                {activeShipment.destinationRegion} · ETA {activeShipment.estimatedDelivery}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveShipment(null)}
              className="text-xs text-[#624B3B] hover:text-[#231108] underline cursor-pointer"
            >
              Close Tracker
            </button>
          </div>

          {activeShipment.status !== 'cancelled' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {MILESTONE_STEPS.map((step, index) => {
                const completed = index <= activeStepIndex;
                const current = index === activeStepIndex;
                return (
                  <div
                    key={step.key}
                    className={`p-3 border rounded-xl ${
                      current
                        ? 'border-[#B85312] bg-[#B85312]/12'
                        : completed
                          ? 'border-[#C8B69F] bg-[#F5EFE6]'
                          : 'border-[#DFD3C3] bg-[#F5EFE6]/70 opacity-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono-data text-[#624B3B]">
                        0{index + 1}
                      </span>
                      {completed && <Check className="w-3.5 h-3.5 text-[#B85312]" />}
                    </div>
                    <p className="mt-1 text-xs font-medium text-[#231108]">{step.label}</p>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-3">
            {[...activeShipment.events].reverse().map((ev, idx) => (
              <div
                key={`${ev.status}-${idx}`}
                className="flex items-start gap-3 pb-3 border-b border-[#DFD3C3] last:border-b-0"
              >
                <div className="p-2 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl text-[#B85312]">
                  {idx === 0 ? <Truck className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-[#231108]">{ev.location}</p>
                    <span className="text-xs font-mono-data text-[#624B3B]">
                      {ev.timestampIso}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm text-[#4A3527]">{ev.note}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Signed-out gate */}
      {!firebaseUser ? (
        <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-8 md:p-10 max-w-2xl shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <UserCheck className="w-7 h-7 text-[#B85312]" />
          <h2 className="mt-4 text-2xl font-semibold text-[#231108]">
            Sign in with Gmail to Track Your Parcels
          </h2>
          <p className="mt-2 text-sm text-[#624B3B] leading-relaxed">
            Parcel tracking is private to the account that placed the order. Sign in with your
            Google / Gmail account to look up or view your shipment tracking numbers.
          </p>
          {authError && (
            <p className="mt-4 text-xs text-[#196432] bg-[#ECFDF5] px-3.5 py-2.5 border border-[#B85312]/45 rounded-xl">
              {authError}
            </p>
          )}
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void signInWithGoogle()}
            className="mt-6 px-6 py-3 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
          >
            {authBusy ? 'Signing in...' : 'Sign in with Google / Gmail'}
          </button>
        </div>
      ) : !isAdmin ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-[#231108]">Your Orders &amp; Tracking</h2>
              <p className="text-xs text-[#624B3B]">
                Tracking numbers are issued by the store owner within 2–3 business days after order verification.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-mono-data text-[#624B3B]">
                {visibleBuyerOrders.length}{' '}
                {visibleBuyerOrders.length === 1 ? 'order' : 'orders'}
              </span>
              {(visibleBuyerOrders.length > 0 || visibleBuyerShipments.length > 0) && (
                <button
                  type="button"
                  disabled={clearingAllHistory}
                  onClick={() => void handleBuyerClearAllHistory()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#9E2B25] hover:text-[#9E2B25] text-xs font-medium text-[#624B3B] rounded-xl disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{clearingAllHistory ? 'Clearing...' : 'Clear All History'}</span>
                </button>
              )}
            </div>
          </div>

          {cancelFeedbackBanner && (
            <div className="p-3.5 bg-[#EDF5EE] border border-[#196432]/30 rounded-xl flex items-center justify-between gap-3 text-xs text-[#196432]">
              <span>{cancelFeedbackBanner}</span>
              <button
                type="button"
                onClick={() => setCancelFeedbackBanner(null)}
                className="text-[#196432] hover:opacity-75 cursor-pointer"
                aria-label="Dismiss notice"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {cancelFeedbackError && (
            <div className="p-3.5 bg-[#FDF2EE] border border-[#9E2B25]/35 rounded-xl flex items-center justify-between gap-3 text-xs text-[#9E2B25]">
              <span>{cancelFeedbackError}</span>
              <button
                type="button"
                onClick={() => setCancelFeedbackError(null)}
                className="text-[#9E2B25] hover:opacity-75 cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {newlyDispatchedOrders.length > 0 && (
            <div className="p-4 bg-[#EDF5EE] border border-[#196432]/35 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#196432]">
              <div className="flex items-start gap-2.5">
                <Truck className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    {newlyDispatchedOrders.length === 1
                      ? newlyDispatchedOrders[0].status === 'delivered'
                        ? `Your order #${newlyDispatchedOrders[0].id} has been delivered!`
                        : `Your order #${newlyDispatchedOrders[0].id} has been dispatched!`
                      : `${newlyDispatchedOrders.length} of your orders have new dispatch/delivery updates!`}
                  </p>
                  <p className="text-[#196432]/85">
                    {newlyDispatchedOrders
                      .map((o) => `#${o.id} (${getOrderStatusLabel(o.status)})`)
                      .join(' · ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={dismissDispatchAlerts}
                className="self-start sm:self-auto px-3 py-1.5 min-h-[34px] bg-white border border-[#196432]/35 rounded-lg text-xs font-semibold text-[#196432] hover:bg-[#E1F0E3] whitespace-nowrap cursor-pointer"
              >
                Mark as Read
              </button>
            </div>
          )}

          {loadingOrders ? (
            <p className="text-sm text-[#624B3B]">Loading your orders...</p>
          ) : visibleBuyerOrders.length === 0 && visibleBuyerShipments.length === 0 ? (
            <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-10 text-center space-y-3">
              <Truck className="w-7 h-7 text-[#B85312] mx-auto" />
              <p className="text-base font-medium text-[#231108]">No orders or parcels yet.</p>
              <p className="text-sm text-[#624B3B] max-w-md mx-auto">
                Once you complete a purchase in the shop, your order will appear here. The store owner sends your tracking number within 2–3 business days.
              </p>
              {onBackToShop && (
                <button
                  type="button"
                  onClick={onBackToShop}
                  className="mt-2 px-5 py-2.5 min-h-[42px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] cursor-pointer"
                >
                  Browse Shop
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {visibleBuyerOrders.map((order) => {
                const isPendingTracking = order.trackingNumber === 'PENDING';
                const elapsed = formatOrderElapsedDays(order.createdAt);
                const isSelected =
                  !isPendingTracking && activeShipment?.trackingNumber === order.trackingNumber;

                return (
                  <div
                    key={order.id}
                    className={`bg-[#FFFDF9] border rounded-2xl p-5 space-y-4 transition-colors ${
                      isSelected ? 'border-[#B85312]' : 'border-[#DFD3C3]'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#DFD3C3]">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono-data font-semibold text-[#231108]">
                            {order.id}
                          </span>
                          <span className="text-[#7A6252]">·</span>
                          <span
                            className={`font-medium ${
                              isOrderDispatchedStatus(order.status) || order.status === 'delivered'
                                ? 'text-[#196432] font-semibold'
                                : 'text-[#B85312]'
                            }`}
                          >
                            {isOrderDispatchedStatus(order.status)
                              ? 'Dispatched'
                              : getOrderStatusLabel(order.status)}
                          </span>
                          <span className="text-[#7A6252]">·</span>
                          <span className="text-[#624B3B]">{formatOrderDate(order.createdAt)}</span>
                        </div>
                        <p className="text-xs text-[#624B3B]">
                          {order.items
                            .map(
                              (i) =>
                                `${i.quantity}× ${i.title}${
                                  i.variationLabel ? ` (${i.variationLabel})` : ''
                                }`
                            )
                            .join(', ')}
                        </p>
                      </div>

                      <div className="text-left sm:text-right shrink-0">
                        <p className="text-base font-mono-data font-semibold text-[#231108]">
                          {formatMoneyFromUsdCents(order.totalUsdCents, currency)}
                        </p>
                        <p className="text-[11px] text-[#624B3B]">
                          {order.shippingCity}, {order.shippingCountry}
                        </p>
                      </div>
                    </div>

                    {/* Visual 4-step progress tracker so buyers always see where their order is */}
                    {order.status !== 'cancelled' && (
                      <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                        {(['Received', 'Preparing', 'Dispatched', 'Delivered'] as const).map(
                          (stepLabel, idx) => {
                            const progressIdx = getBuyerProgressIndex(order.status);
                            const reached = progressIdx >= idx;
                            const isCurrent = progressIdx === idx;
                            return (
                              <div key={stepLabel} className="space-y-1">
                                <div
                                  className={`h-1.5 rounded-full transition-colors ${
                                    reached
                                      ? progressIdx >= 2 && idx >= 2
                                        ? 'bg-[#1F7A3E]'
                                        : 'bg-[#B85312]'
                                      : 'bg-[#EAE0D3]'
                                  }`}
                                />
                                <p
                                  className={`text-[10px] sm:text-[11px] leading-tight ${
                                    isCurrent
                                      ? 'font-bold text-[#231108]'
                                      : reached
                                        ? 'font-medium text-[#4A3527]'
                                        : 'text-[#8E7664]'
                                  }`}
                                >
                                  {stepLabel}
                                </p>
                              </div>
                            );
                          }
                        )}
                      </div>
                    )}

                    {/* Accurate status & dispatch notification banner */}
                    {order.status === 'delivered' ? (
                      <div className="p-4 bg-[#EDF5EE] border border-[#196432]/30 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 text-[#196432] shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-[#196432]">
                              Order Delivered
                            </p>
                            <p className="text-xs text-[#4A3527]">
                              Updated {formatOrderDate(order.updatedAt || order.createdAt)}
                              {!isPendingTracking ? ` · Tracking ${order.trackingNumber}` : ''}.
                            </p>
                          </div>
                        </div>
                        {!isPendingTracking && (
                          <button
                            type="button"
                            onClick={() => void lookupShipment(order.trackingNumber)}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[38px] bg-[#1F7A3E] text-white text-xs font-semibold rounded-xl hover:bg-[#196432] shrink-0 cursor-pointer"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>{isSelected ? 'Tracking Active' : 'View Details'}</span>
                          </button>
                        )}
                      </div>
                    ) : isOrderDispatchedStatus(order.status) ? (
                      <div className="p-4 bg-[#EDF5EE] border border-[#196432]/35 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <Truck className="w-4 h-4 text-[#196432] shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-[#196432]">
                              Your order has been dispatched · {getOrderStatusLabel(order.status)}
                            </p>
                            <p className="text-xs text-[#4A3527]">
                              Updated {formatOrderDate(order.updatedAt || order.trackingSentAt || order.createdAt)} ·{' '}
                              {isPendingTracking
                                ? `${order.carrier} — tracking number will appear here once issued.`
                                : `Tracking: ${order.trackingNumber} (${order.carrier})`}
                            </p>
                          </div>
                        </div>
                        {!isPendingTracking ? (
                          <button
                            type="button"
                            onClick={() => void lookupShipment(order.trackingNumber)}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[38px] bg-[#1F7A3E] text-white text-xs font-semibold rounded-xl hover:bg-[#196432] shrink-0 cursor-pointer"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>{isSelected ? 'Tracking Active' : 'Track Parcel'}</span>
                          </button>
                        ) : (
                          <span className="font-mono-data text-[11px] font-semibold text-[#196432] whitespace-nowrap shrink-0">
                            On the Way
                          </span>
                        )}
                      </div>
                    ) : isPendingTracking ? (
                      <div className="p-4 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <Clock className="w-4 h-4 text-[#B85312] shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-[#231108]">
                              {order.status === 'order_placed'
                                ? 'Order Confirmed · Preparing for Dispatch'
                                : 'Order Received · Waiting for Store Review'}
                            </p>
                            <p className="text-xs text-[#624B3B]">
                              {elapsed.label}. You will see a dispatch banner right here as soon as your order leaves our hands.
                            </p>
                          </div>
                        </div>
                        <span className="font-mono-data text-[11px] text-[#B85312] whitespace-nowrap shrink-0">
                          {order.status === 'order_placed' ? 'Preparing' : 'Pending Review'}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <p className="text-xs text-[#231108]">
                            Tracking Number:{' '}
                            <span className="font-mono-data font-semibold text-[#B85312]">
                              {order.trackingNumber}
                            </span>{' '}
                            · {order.carrier}
                          </p>
                          {order.trackingSentAt ? (
                            <p className="text-[11px] text-[#624B3B]">
                              Sent by store owner on {formatOrderDate(order.trackingSentAt)}
                            </p>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => void lookupShipment(order.trackingNumber)}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] shrink-0 cursor-pointer"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>{isSelected ? 'Tracking Active' : 'Track Parcel'}</span>
                        </button>
                      </div>
                    )}

                    {/* Cancel request status, pre-dispatch request controls, or Dispatched badge */}
                    {order.status === 'cancelled' ? (
                      <div className="pt-3 border-t border-[#DFD3C3] flex items-center gap-2 text-xs text-[#9E2B25]">
                        <XCircle className="w-4 h-4 shrink-0" />
                        <span>
                          Order cancelled
                          {order.cancelResolvedAt
                            ? ` on ${formatOrderDate(order.cancelResolvedAt)}`
                            : ''}
                          .
                        </span>
                      </div>
                    ) : isOrderDispatchedStatus(order.status) ? (
                      <div className="pt-3 border-t border-[#DFD3C3] flex flex-wrap items-center justify-between gap-2 text-xs">
                        <p className="text-[#4A3527]">
                          This order has been dispatched — cancellation requests are closed.
                        </p>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#EDF5EE] border border-[#196432]/30 text-[#196432] font-semibold rounded-xl whitespace-nowrap">
                          <Truck className="w-3.5 h-3.5" />
                          <span>Dispatched</span>
                        </span>
                      </div>
                    ) : (
                      (() => {
                        const canRequestCancel =
                          order.status === 'not_placed' || order.status === 'order_placed';
                        const isComposingCancel = cancelRequestOrderId === order.id;
                        if (
                          !canRequestCancel &&
                          order.cancelRequestStatus !== 'pending' &&
                          order.cancelRequestStatus !== 'declined'
                        ) {
                          return null;
                        }
                        return (
                          <div className="pt-3 border-t border-[#DFD3C3] space-y-3">
                            {order.cancelRequestStatus === 'pending' ? (
                              <div className="p-3.5 bg-[#FBF2E4] border border-[#B85312]/35 rounded-xl space-y-1">
                                <p className="text-xs font-semibold text-[#B85312] flex items-center gap-1.5">
                                  <Clock className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    Cancel request sent — waiting for store owner review
                                  </span>
                                </p>
                                {order.cancelRequestReason ? (
                                  <p className="text-xs text-[#624B3B]">
                                    Reason: {order.cancelRequestReason}
                                  </p>
                                ) : null}
                              </div>
                            ) : (
                              <>
                                {order.cancelRequestStatus === 'declined' && (
                                  <p className="text-xs text-[#624B3B]">
                                    Your previous cancel request was declined by the store owner.
                                  </p>
                                )}

                                {canRequestCancel && !isComposingCancel && (
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[11px] text-[#624B3B]">
                                      Changed your mind? You can request cancellation before this order is dispatched.
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCancelFeedbackError(null);
                                        setCancelFeedbackBanner(null);
                                        setCancelRequestOrderId(order.id);
                                        setDraftCancelReason('');
                                      }}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#9E2B25] text-xs font-medium text-[#9E2B25] rounded-xl whitespace-nowrap cursor-pointer"
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                      <span>Request Cancellation</span>
                                    </button>
                                  </div>
                                )}

                                {canRequestCancel && isComposingCancel && (
                                  <div className="p-4 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl space-y-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <p className="text-xs font-semibold text-[#231108]">
                                        Request Order Cancellation
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setCancelRequestOrderId(null);
                                          setDraftCancelReason('');
                                        }}
                                        className="text-xs text-[#624B3B] hover:text-[#231108] cursor-pointer"
                                      >
                                        Close
                                      </button>
                                    </div>
                                    <div>
                                      <label className="block text-[11px] text-[#624B3B] mb-1">
                                        Reason (optional)
                                      </label>
                                      <textarea
                                        value={draftCancelReason}
                                        onChange={(e) => setDraftCancelReason(e.target.value)}
                                        maxLength={300}
                                        rows={2}
                                        placeholder="Let the store owner know why you want to cancel..."
                                        className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                                      />
                                      <p className="mt-1 text-[10px] text-[#7A6252] text-right">
                                        {draftCancelReason.length}/300
                                      </p>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setCancelRequestOrderId(null);
                                          setDraftCancelReason('');
                                        }}
                                        className="px-3.5 py-2 min-h-[38px] text-xs font-medium text-[#624B3B] hover:text-[#231108] cursor-pointer"
                                      >
                                        Keep Order
                                      </button>
                                      <button
                                        type="button"
                                        disabled={submittingCancelRequest}
                                        onClick={() => void handleSubmitCancelRequest(order)}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] bg-[#9E2B25] text-white text-xs font-semibold rounded-xl hover:opacity-90 disabled:opacity-50 cursor-pointer"
                                      >
                                        <Send className="w-3.5 h-3.5" />
                                        <span>
                                          {submittingCancelRequest
                                            ? 'Sending...'
                                            : 'Send Cancel Request'}
                                        </span>
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })()
                    )}
                    <div className="pt-3 border-t border-[#DFD3C3] flex items-center justify-end">
                      <button
                        type="button"
                        disabled={removingOrderId === order.id || clearingAllHistory}
                        onClick={() => void handleBuyerRemoveOrder(order)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] bg-[#F5EFE6] border border-[#DFD3C3] hover:border-[#9E2B25] hover:text-[#9E2B25] text-xs font-medium text-[#624B3B] rounded-xl disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{removingOrderId === order.id ? 'Removing...' : 'Remove'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}

              {visibleBuyerShipments.map((ship) => {
                const isSelected = activeShipment?.trackingNumber === ship.trackingNumber;
                return (
                  <div
                    key={ship.trackingNumber}
                    className={`bg-[#FFFDF9] border rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                      isSelected ? 'border-[#B85312]' : 'border-[#DFD3C3]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono-data font-semibold text-[#231108]">
                          {ship.trackingNumber}
                        </span>
                        <span className="text-[#7A6252]">·</span>
                        <span className="font-medium text-[#B85312]">
                          {getOrderStatusLabel(ship.status)}
                        </span>
                      </div>
                      <p className="text-xs text-[#624B3B]">
                        {ship.carrier} · {ship.originHub} → {ship.destinationRegion}
                      </p>
                      <p className="text-[11px] text-[#7A6252]">ETA {ship.estimatedDelivery}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void lookupShipment(ship.trackingNumber)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] cursor-pointer"
                      >
                        <Truck className="w-3.5 h-3.5" />
                        <span>{isSelected ? 'Tracking Active' : 'Track Parcel'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBuyerRemoveShipment(ship.trackingNumber)}
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 min-h-[40px] bg-[#F5EFE6] border border-[#DFD3C3] hover:border-[#9E2B25] hover:text-[#9E2B25] text-xs font-medium text-[#624B3B] rounded-xl cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {isAdmin && (
            <div className="space-y-4">
              <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.45)]">
                <div className="space-y-1">
                  <p className="text-[11px] uppercase tracking-[0.12em] text-[#B85312]">
                    Payment Destination & Receiving Card
                  </p>
                  <p className="text-sm font-semibold text-[#231108]">
                    {defaultPayout ? (
                      <>
                        {defaultPayout.brand}{' '}
                        <span className="font-mono-data">•••• {defaultPayout.last4}</span> · Settles
                        in {defaultPayout.settlementCurrency} ({defaultPayout.holderName})
                      </>
                    ) : (
                      'No receiving payout card configured yet'
                    )}
                  </p>
                  <p className="text-xs text-[#624B3B] max-w-2xl">
                    Orders currently process in sandbox gateway mode (recording order & card
                    summaries without live bank transfers). Add your receiving card here; connecting
                    a live processor (e.g. Stripe Connect or PayPal Business) is required to settle
                    real money.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowPayoutDrawer((v) => !v)}
                    className="px-4 py-2.5 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] whitespace-nowrap cursor-pointer"
                  >
                    {showPayoutDrawer
                      ? 'Hide Payout Settings'
                      : defaultPayout
                        ? 'Manage Receiving Card'
                        : 'Add Your Receiving Card'}
                  </button>
                  {onOpenVendorPayouts && (
                    <button
                      type="button"
                      onClick={onOpenVendorPayouts}
                      className="px-4 py-2.5 min-h-[40px] border border-[#D4C5B2] bg-[#F5EFE6] rounded-xl text-xs font-medium text-[#231108] hover:border-[#B85312]/60 whitespace-nowrap cursor-pointer"
                    >
                      Open Active Listings
                    </button>
                  )}
                </div>
              </div>

              {showPayoutDrawer && <PayoutSettingsPanel currency={currency} orders={orders} />}
            </div>
          )}

          {/* 5-Column Order Category Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border border-[#DFD3C3] bg-[#FFFDF9] rounded-2xl overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-[#DFD3C3]">
            <button
              type="button"
              onClick={() => setStatusFilter('not_placed')}
              className="p-5 text-left hover:bg-[#EDE3D4] transition-colors cursor-pointer"
            >
              <p className="text-xs text-[#624B3B]">Not Placed</p>
              <p className="mt-1 text-2xl font-semibold text-[#B85312] font-mono-data tabular-nums">
                {totalNotPlacedCount}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className="p-5 text-left hover:bg-[#EDE3D4] transition-colors cursor-pointer"
            >
              <p className="text-xs text-[#624B3B]">Dispatched</p>
              <p className="mt-1 text-2xl font-semibold text-[#231108] font-mono-data tabular-nums">
                {awaitingDispatchCount}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('transit')}
              className="p-5 text-left hover:bg-[#EDE3D4] transition-colors cursor-pointer"
            >
              <p className="text-xs text-[#624B3B]">In Transit</p>
              <p className="mt-1 text-2xl font-semibold text-[#231108] font-mono-data tabular-nums">
                {inTransitCount}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('delivered')}
              className="p-5 text-left hover:bg-[#EDE3D4] transition-colors cursor-pointer"
            >
              <p className="text-xs text-[#624B3B]">Delivered</p>
              <p className="mt-1 text-2xl font-semibold text-[#231108] font-mono-data tabular-nums">
                {deliveredCount}
              </p>
            </button>
            <div className="p-5 col-span-2 sm:col-span-1">
              <p className="text-xs text-[#624B3B]">Order Volume ({currency})</p>
              <p className="mt-1 text-2xl font-semibold text-[#231108] font-mono-data tabular-nums">
                {formatMoneyFromUsdCents(totalVolumeUsdCents, currency)}
              </p>
            </div>
          </div>

          {pendingCancelCount > 0 && (
            <div className="p-4 bg-[#FDF2EE] border border-[#9E2B25]/35 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#9E2B25]">
              <div className="flex items-center gap-2 font-medium">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>
                  {pendingCancelCount} order cancel{' '}
                  {pendingCancelCount === 1 ? 'request is' : 'requests are'} awaiting your review.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="text-xs font-semibold underline self-start sm:self-auto cursor-pointer"
              >
                Show All Orders
              </button>
            </div>
          )}

          {/* Unified Order Categories & Search Toolbar */}
          <div className="space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    ['all', `All Orders (${orders.length + savedOrders.length})`],
                    ['not_placed', `Not Placed (${totalNotPlacedCount})`],
                    ['pending', `Dispatched (${awaitingDispatchCount})`],
                    ['transit', `In Transit (${inTransitCount})`],
                    ['delivered', `Delivered (${deliveredCount})`],
                  ] as [OrderCategoryFilter, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`px-3.5 py-2 min-h-[40px] text-xs font-medium rounded-xl whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      statusFilter === key
                        ? 'bg-[#B85312] text-white font-semibold'
                        : 'bg-[#FFFDF9] border border-[#DFD3C3] text-[#624B3B] hover:text-[#231108]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto">
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[#624B3B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isAdmin
                        ? 'Filter by buyer, location, item...'
                        : 'Filter by order ID, tracking code, or item...'
                    }
                    className="w-full pl-9 pr-3 py-2.5 min-h-[42px] text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                  />
                </div>
                {isAdmin && (orders.length > 0 || savedOrders.length > 0) && (
                  <button
                    type="button"
                    disabled={clearingAllHistory}
                    onClick={() => void handleOwnerClearAllOrders()}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[42px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#9E2B25] hover:text-[#9E2B25] text-xs font-medium text-[#624B3B] rounded-xl disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{clearingAllHistory ? 'Clearing...' : 'Clear All History'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Storage Location sub-filter when viewing Not Placed orders */}
            {statusFilter === 'not_placed' && savedLocations.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[11px] uppercase tracking-[0.1em] text-[#624B3B] mr-1 shrink-0">
                  Storage Location:
                </span>
                <button
                  type="button"
                  onClick={() => setLocationFilter('all')}
                  className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                    locationFilter === 'all'
                      ? 'bg-[#EDE3D4] border border-[#B85312] text-[#B85312]'
                      : 'bg-[#FFFDF9] border border-[#DFD3C3] text-[#624B3B] hover:text-[#231108]'
                  }`}
                >
                  All Locations ({savedOrders.length})
                </button>
                {savedLocations.map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => setLocationFilter(loc)}
                    className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                      locationFilter === loc
                        ? 'bg-[#EDE3D4] border border-[#B85312] text-[#B85312]'
                        : 'bg-[#FFFDF9] border border-[#DFD3C3] text-[#624B3B] hover:text-[#231108]'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
            )}
          </div>

          {savedBanner && (
            <div className="p-3.5 bg-[#FFFDF9] border border-[#B85312]/45 rounded-xl text-xs text-[#B85312] font-medium flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span>{savedBanner}</span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {lastUpdatedOrder &&
                  (isOrderDispatchedStatus(lastUpdatedOrder.status) ||
                    lastUpdatedOrder.status === 'delivered') && (
                    <>
                      <a
                        href={buildBuyerDispatchMailto(lastUpdatedOrder)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] bg-[#B85312] text-white rounded-lg text-xs font-semibold hover:bg-[#A0460E] cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Email Buyer</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopyDispatchMessage(lastUpdatedOrder)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] bg-[#F5EFE6] border border-[#D4C5B2] text-[#231108] rounded-lg text-xs font-semibold hover:border-[#B85312] cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>
                          {copiedDispatchOrderId === lastUpdatedOrder.id
                            ? 'Copied!'
                            : 'Copy Update'}
                        </span>
                      </button>
                    </>
                  )}
                <button
                  type="button"
                  onClick={() => {
                    setSavedBanner(null);
                    setLastUpdatedOrder(null);
                  }}
                  className="text-[#624B3B] hover:text-[#231108] cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {savedOrderError && !detailSelection && (
            <div className="p-3.5 bg-[#ECFDF5] border border-[#B85312]/45 rounded-xl text-xs text-[#196432]">
              {savedOrderError}
            </div>
          )}

          {loadingOrders ? (
            <p className="text-sm text-[#624B3B]">Loading orders...</p>
          ) : (
            <div className="space-y-8">
              {/* Not Placed Saved Drafts Section (shown in 'not_placed' tab or when present in 'all') */}
              {showSavedSection &&
                (filteredSavedOrders.length > 0 || (statusFilter === 'not_placed' && filteredOrders.length === 0)) && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold text-[#231108] flex items-center gap-2">
                          <BookmarkCheck className="w-4 h-4 text-[#B85312]" />
                          <span>Not Placed Orders</span>
                        </h2>
                        <p className="text-xs text-[#624B3B]">
                          New incoming orders and stored orders wait here until you move them to
                          Dispatched or In Transit (no tracking number required).
                        </p>
                      </div>
                      <span className="text-xs font-mono-data text-[#624B3B]">
                        {filteredSavedOrders.length} stored
                      </span>
                    </div>

                    {filteredSavedOrders.length === 0 ? (
                      <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-10 text-center space-y-2">
                        <BookmarkCheck className="w-7 h-7 text-[#B85312] mx-auto" />
                        <p className="text-base font-medium text-[#231108]">
                          No unplaced orders yet.
                        </p>
                        <p className="text-sm text-[#624B3B] max-w-md mx-auto">
                          New customer orders automatically arrive here in Not Placed until you move
                          them to Dispatched or In Transit.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {filteredSavedOrders.map((saved) => renderSavedOrderCard(saved))}
                      </div>
                    )}
                  </div>
                )}

              {/* Incoming Not Placed / Placed / In Transit / Delivered Orders Section */}
              {showPlacedSection &&
                (statusFilter !== 'all' || filteredOrders.length > 0 || filteredSavedOrders.length === 0) && (
                  <div className="space-y-4">
                    {filteredOrders.length > 0 &&
                      (statusFilter === 'not_placed' || (statusFilter === 'all' && filteredSavedOrders.length > 0)) && (
                        <div className="flex items-center justify-between pt-2 border-t border-[#DFD3C3]">
                          <h2 className="text-base font-semibold text-[#231108]">
                            {statusFilter === 'not_placed'
                              ? 'Incoming Customer Orders (Not Placed)'
                              : 'Orders Queue'}
                          </h2>
                          <span className="text-xs font-mono-data text-[#624B3B]">
                            {filteredOrders.length} orders
                          </span>
                        </div>
                      )}

                    {filteredOrders.length === 0 ? (
                      <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-10 text-center space-y-2">
                        <Package className="w-7 h-7 text-[#B85312] mx-auto" />
                        <p className="text-base font-medium text-[#231108]">
                          No orders found in this category.
                        </p>
                        <p className="text-sm text-[#624B3B]">
                          {isAdmin
                            ? 'Orders placed by customers or moved from Not Placed will appear here with recipient details, payment summaries, and optional tracking codes.'
                            : 'When you purchase items, your order will appear here with status updates.'}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {filteredOrders.map((order) => {
                          const isPendingTracking = order.trackingNumber === 'PENDING';
                          const elapsed = formatOrderElapsedDays(order.createdAt);
                          const canAdvance = isAdmin;
                          const nextTransition = canAdvance
                            ? NEXT_STATUS_MAP[order.status]
                            : undefined;
                          const statusLabel = getOrderStatusLabel(order.status);
                          const isComposingTracking =
                            issuingOrderId === order.id && !detailSelection;

                          return (
                            <article
                              key={order.id}
                              className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl p-6 space-y-5 shadow-[0_18px_40px_-15px_rgba(0,0,0,0.45)]"
                            >
                              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#DFD3C3]">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="font-mono-data font-semibold text-[#231108]">
                                      {order.id}
                                    </span>
                                    <span className="text-[#7A6252]">·</span>
                                    <span className="text-[#624B3B]">
                                      {formatOrderDate(order.createdAt)}
                                    </span>
                                    <span className="text-[#7A6252]">·</span>
                                    <span className="font-medium text-[#B85312]">{statusLabel}</span>
                                    {isPendingTracking && (
                                      <>
                                        <span className="text-[#7A6252]">·</span>
                                        <span className="text-[#196432]">{elapsed.label}</span>
                                      </>
                                    )}
                                  </div>
                                  <h3 className="mt-1.5 text-lg font-semibold text-[#231108]">
                                    {order.recipientName}{' '}
                                    <span className="text-sm font-normal text-[#624B3B]">
                                      ({order.buyerEmail})
                                    </span>
                                  </h3>
                                </div>

                                <div className="text-left md:text-right">
                                  <p className="text-lg font-mono-data font-semibold text-[#231108]">
                                    {formatMoneyFromUsdCents(order.totalUsdCents, currency)}
                                  </p>
                                  <p className="text-xs text-[#624B3B] font-mono-data">
                                    Checkout: {order.currency} · USD{' '}
                                    {formatMoneyFromUsdCents(order.totalUsdCents, 'USD')}
                                  </p>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
                                <div>
                                  <p className="text-xs uppercase tracking-[0.1em] text-[#624B3B] mb-2">
                                    Items Ordered
                                  </p>
                                  <ul className="space-y-1.5">
                                    {order.items.map((item, idx) => (
                                      <li
                                        key={`${item.productId}-${idx}`}
                                        className="flex items-baseline justify-between gap-2 text-xs text-[#231108]"
                                      >
                                        <span>
                                          <strong className="tabular-nums">{item.quantity}×</strong>{' '}
                                          {item.title}
                                          {item.variationLabel && (
                                            <span className="text-[#B85312]">
                                              {' '}
                                              ({item.variationLabel})
                                            </span>
                                          )}
                                        </span>
                                        <span className="font-mono-data text-[#624B3B] shrink-0">
                                          {formatMoneyFromUsdCents(
                                            item.unitPriceUsdCents * item.quantity,
                                            currency
                                          )}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>

                                <div>
                                  <p className="text-xs uppercase tracking-[0.1em] text-[#624B3B] mb-2">
                                    Delivery Destination
                                  </p>
                                  <p className="text-xs text-[#231108] leading-relaxed">
                                    {order.shippingAddress}
                                    <br />
                                    {order.shippingCity}, {order.shippingPostalCode}
                                    <br />
                                    <span className="font-medium text-[#B85312]">
                                      {order.shippingCountry}
                                    </span>
                                  </p>
                                </div>

                                <div>
                                  <p className="text-xs uppercase tracking-[0.1em] text-[#624B3B] mb-2">
                                    Payment &amp; Courier
                                  </p>
                                  <p className="text-xs text-[#231108] flex items-center gap-1.5">
                                    <CreditCard className="w-3.5 h-3.5 text-[#B85312]" />
                                    <span>
                                      {order.paymentBrand}{' '}
                                      <span className="font-mono-data">
                                        •••• {order.paymentLast4}
                                      </span>
                                    </span>
                                  </p>
                                  <p className="mt-1 text-xs text-[#624B3B]">
                                    {order.carrier} ·{' '}
                                    <span className="font-mono-data text-[#231108]">
                                      {isPendingTracking
                                        ? 'Tracking Pending (2–3 day window)'
                                        : order.trackingNumber}
                                    </span>
                                  </p>
                                  {order.trackingSentAt ? (
                                    <p className="mt-1 text-[11px] text-[#B85312]">
                                      Sent {formatOrderDate(order.trackingSentAt)}
                                    </p>
                                  ) : null}
                                </div>
                              </div>

                              {order.cancelRequestStatus === 'pending' && (
                                <div className="p-4 bg-[#FDF2EE] border border-[#9E2B25]/35 rounded-2xl flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                  <div className="space-y-1">
                                    <p className="text-xs font-semibold text-[#9E2B25] flex items-center gap-1.5">
                                      <XCircle className="w-4 h-4 shrink-0" />
                                      <span>Cancel Request Pending</span>
                                      {order.cancelRequestedAt ? (
                                        <span className="font-normal text-[#624B3B]">
                                          · {formatOrderDate(order.cancelRequestedAt)}
                                        </span>
                                      ) : null}
                                    </p>
                                    <p className="text-xs text-[#231108]">
                                      {order.cancelRequestReason
                                        ? `Buyer reason: "${order.cancelRequestReason}"`
                                        : 'No reason provided by the buyer.'}
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      disabled={resolvingCancelOrderId === order.id}
                                      onClick={() =>
                                        void handleResolveCancelRequest(order, 'approved')
                                      }
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-[#9E2B25] text-white text-xs font-semibold rounded-xl hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>
                                        {resolvingCancelOrderId === order.id
                                          ? 'Updating...'
                                          : 'Approve & Cancel Order'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={resolvingCancelOrderId === order.id}
                                      onClick={() =>
                                        void handleResolveCancelRequest(order, 'declined')
                                      }
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#231108] text-xs font-medium text-[#231108] rounded-xl disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      <span>Decline Request</span>
                                    </button>
                                  </div>
                                </div>
                              )}

                              {order.cancelRequestStatus === 'approved' && (
                                <p className="text-xs text-[#9E2B25] flex items-center gap-1.5">
                                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    Cancel request approved
                                    {order.cancelResolvedAt
                                      ? ` on ${formatOrderDate(order.cancelResolvedAt)}`
                                      : ''}
                                    .
                                  </span>
                                </p>
                              )}

                              {order.cancelRequestStatus === 'declined' && (
                                <p className="text-xs text-[#624B3B]">
                                  Cancel request declined
                                  {order.cancelResolvedAt
                                    ? ` on ${formatOrderDate(order.cancelResolvedAt)}`
                                    : ''}
                                  .
                                </p>
                              )}

                              {isPrimaryOwner && isComposingTracking && (
                                <div className="p-4 sm:p-5 bg-[#F5EFE6] border border-[#B85312]/40 rounded-2xl space-y-3">
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-[#B85312] flex items-center gap-1.5">
                                      <ShieldCheck className="w-4 h-4" />
                                      <span>Owner Only · Send Tracking Number to Buyer</span>
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => setDraftTrackingCode(generateTrackingSuggestion())}
                                      className="text-[11px] text-[#B85312] hover:underline cursor-pointer"
                                    >
                                      Generate New Code
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <div>
                                      <label className="block text-[11px] text-[#624B3B] mb-1">
                                        Tracking Number
                                      </label>
                                      <input
                                        type="text"
                                        value={draftTrackingCode}
                                        onChange={(e) => setDraftTrackingCode(e.target.value)}
                                        placeholder="e.g. MRD-482910"
                                        className="w-full px-3 py-2 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] text-[#624B3B] mb-1">
                                        Carrier
                                      </label>
                                      <input
                                        type="text"
                                        value={draftCarrier}
                                        onChange={(e) => setDraftCarrier(e.target.value)}
                                        placeholder="DHL Express International"
                                        className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] text-[#624B3B] mb-1">
                                        Estimated Delivery
                                      </label>
                                      <input
                                        type="text"
                                        value={draftTrackingEta}
                                        onChange={(e) => setDraftTrackingEta(e.target.value)}
                                        placeholder="e.g. Dec 24, 2026"
                                        className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                                      />
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-[11px] text-[#624B3B] mb-1">
                                      Dispatch Note for Buyer
                                    </label>
                                    <input
                                      type="text"
                                      maxLength={200}
                                      value={draftTrackingNote}
                                      onChange={(e) => setDraftTrackingNote(e.target.value)}
                                      placeholder="Parcel dispatched from origin hub"
                                      className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                                    />
                                  </div>
                                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setIssuingOrderId(null)}
                                      className="px-3.5 py-2 text-xs text-[#624B3B] hover:text-[#231108] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={sendingTracking}
                                      onClick={() => void handleSendTrackingNumber(order)}
                                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 cursor-pointer"
                                    >
                                      <Send className="w-3.5 h-3.5" />
                                      <span>
                                        {sendingTracking
                                          ? 'Sending...'
                                          : 'Send Tracking Number to Buyer'}
                                      </span>
                                    </button>
                                  </div>
                                </div>
                              )}

                              <div className="pt-4 border-t border-[#DFD3C3] flex flex-wrap items-center justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openOrderDetails({ kind: 'placed', id: order.id })
                                    }
                                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-xl cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-[#B85312]" />
                                    <span>Order Details</span>
                                  </button>

                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={removingOrderId === order.id || clearingAllHistory}
                                      onClick={() => void handleOwnerRemoveOrder(order)}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] bg-[#F5EFE6] border border-[#DFD3C3] hover:border-[#9E2B25] hover:text-[#9E2B25] text-xs font-medium text-[#624B3B] rounded-xl disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>
                                        {removingOrderId === order.id ? 'Removing...' : 'Remove'}
                                      </span>
                                    </button>
                                  )}

                                  {!isPendingTracking && (
                                    <button
                                      type="button"
                                      onClick={() => void lookupShipment(order.trackingNumber)}
                                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B85312] hover:underline cursor-pointer min-h-[40px]"
                                    >
                                      <Truck className="w-3.5 h-3.5" />
                                      <span>View Live Tracking ({order.trackingNumber})</span>
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  {isAdmin && order.status === 'not_placed' && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={advancingOrderId === order.id}
                                        onClick={() => void handleSetOrderStage(order, 'dispatched')}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                      >
                                        <span>
                                          {advancingOrderId === order.id
                                            ? 'Updating...'
                                            : 'Move to Dispatched'}
                                        </span>
                                        <ArrowRight className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={advancingOrderId === order.id}
                                        onClick={() => void handleSetOrderStage(order, 'in_transit')}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#FFFDF9] border border-[#B85312] text-[#B85312] text-xs font-semibold rounded-xl hover:bg-[#EDE3D4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                      >
                                        <span>Move to In Transit</span>
                                        <Truck className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}

                                  {isAdmin && order.status === 'order_placed' && (
                                    <button
                                      type="button"
                                      disabled={advancingOrderId === order.id}
                                      onClick={() => void handleSetOrderStage(order, 'dispatched')}
                                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                    >
                                      <span>
                                        {advancingOrderId === order.id
                                          ? 'Updating...'
                                          : 'Mark Dispatched'}
                                      </span>
                                      <Truck className="w-3.5 h-3.5" />
                                    </button>
                                  )}

                                  {isAdmin &&
                                    order.status !== 'not_placed' &&
                                    order.status !== 'order_placed' &&
                                    nextTransition && (
                                      <button
                                        type="button"
                                        disabled={advancingOrderId === order.id}
                                        onClick={() => void handleAdvanceMilestone(order)}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                      >
                                        <span>
                                          {advancingOrderId === order.id
                                            ? 'Updating...'
                                            : nextTransition.label}
                                        </span>
                                        <ArrowRight className="w-3.5 h-3.5" />
                                      </button>
                                    )}

                                  {isAdmin &&
                                    (isOrderDispatchedStatus(order.status) ||
                                      order.status === 'delivered') && (
                                      <>
                                        <a
                                          href={buildBuyerDispatchMailto(order)}
                                          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] bg-[#EDF5EE] border border-[#196432]/35 text-[#196432] hover:bg-[#E1F0E3] text-xs font-semibold rounded-xl whitespace-nowrap cursor-pointer"
                                        >
                                          <Mail className="w-3.5 h-3.5" />
                                          <span>Email Buyer</span>
                                        </a>
                                        <button
                                          type="button"
                                          onClick={() => void handleCopyDispatchMessage(order)}
                                          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] bg-[#F5EFE6] border border-[#D4C5B2] text-[#231108] hover:border-[#B85312] text-xs font-medium rounded-xl whitespace-nowrap cursor-pointer"
                                        >
                                          <Copy className="w-3.5 h-3.5" />
                                          <span>
                                            {copiedDispatchOrderId === order.id
                                              ? 'Copied!'
                                              : 'Copy Update'}
                                          </span>
                                        </button>
                                      </>
                                    )}

                                  {isPrimaryOwner && (
                                    <button
                                      type="button"
                                      onClick={() => openTrackingComposer(order)}
                                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#F5EFE6] border border-[#D4C5B2] text-[#231108] hover:border-[#B85312] text-xs font-semibold rounded-xl whitespace-nowrap cursor-pointer"
                                    >
                                      <Send className="w-3.5 h-3.5" />
                                      <span>
                                        {isComposingTracking
                                          ? 'Hide Tracking Form'
                                          : isPendingTracking
                                            ? 'Send Tracking Number'
                                            : 'Update Tracking'}
                                      </span>
                                    </button>
                                  )}

                                  {!isPrimaryOwner && isPendingTracking && (
                                    <span className="inline-flex items-center gap-1.5 text-xs text-[#624B3B]">
                                      <Lock className="w-3.5 h-3.5 text-[#B85312]" />
                                      <span>Tracking will be shared by store owner when ready</span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
            </div>
          )}
        </>
      )}

      {/* Order Details Modal (Admin Only) */}
      {isAdmin && detailSelection && (detailSavedOrder || detailPlacedOrder) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-[#231108]/75 backdrop-blur-sm"
          onClick={() => setDetailSelection(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Order Details"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-[#FFFDF9] border border-[#D4C5B2] rounded-3xl shadow-[0_32px_90px_-15px_rgba(0,0,0,0.85)]"
          >
            {detailSavedOrder ? (
              <div className="p-6 sm:p-8 space-y-6">
                {/* Modal Header */}
                <div className="flex items-start justify-between gap-4 pb-5 border-b border-[#DFD3C3]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono-data font-semibold text-[#231108]">
                        {detailSavedOrder.id}
                      </span>
                      <span className="text-[#7A6252]">·</span>
                      <span className="font-medium text-[#B85312]">Not Placed</span>
                      <span className="text-[#7A6252]">·</span>
                      <span className="text-[#4A3527]">
                        Stored in {detailSavedOrder.storageLocation}
                      </span>
                    </div>
                    <h2 className="mt-1.5 text-2xl font-semibold text-[#231108]">
                      Order Details
                    </h2>
                    <p className="mt-1 text-xs text-[#624B3B]">
                      Saved {formatOrderDate(detailSavedOrder.createdAt)} · Currently not placed, not
                      in transit, and not delivered.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailSelection(null)}
                    aria-label="Close Order Details"
                    className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl text-[#624B3B] hover:text-[#231108] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {detailError && (
                  <div className="p-3.5 bg-[#ECFDF5] border border-[#B85312]/45 rounded-xl text-xs text-[#196432]">
                    {detailError}
                  </div>
                )}

                {/* Add Order Stage Controls */}
                <div className="p-5 bg-[#F5EFE6] border border-[#B85312]/35 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs uppercase tracking-[0.12em] text-[#B85312] font-medium">
                        Move Order to Stage
                      </p>
                      <p className="text-xs text-[#624B3B] mt-0.5">
                        {isAdmin
                          ? 'Choose which stage to add this order to right now.'
                          : 'Confirm delivery details and move this order into Dispatched.'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {DIRECT_STAGES.filter((st) =>
                      isPrimaryOwner ? st.key !== 'not_placed' : st.key === 'not_placed'
                    ).map(
                      (stage) => (
                        <button
                          key={stage.key}
                          type="button"
                          disabled={placingSavedId === detailSavedOrder.id}
                          onClick={() => void handlePlaceSavedOrder(detailSavedOrder, stage.key)}
                          className={`p-3.5 min-h-[54px] text-left rounded-xl border transition-all cursor-pointer disabled:opacity-50 ${
                            stage.key === 'dispatched'
                              ? 'bg-[#B85312] text-white border-[#B85312] hover:bg-[#A0460E]'
                              : 'bg-[#FFFDF9] text-[#231108] border-[#D4C5B2] hover:border-[#B85312]'
                          }`}
                        >
                          <span className="flex items-center justify-between gap-2 text-xs font-semibold">
                            <span>
                              {placingSavedId === detailSavedOrder.id
                                ? 'Updating...'
                                : stage.notPlacedAction}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                          </span>
                          <span
                            className={`mt-1 block text-[11px] leading-snug ${
                              stage.key === 'dispatched' ? 'text-white/90' : 'text-[#624B3B]'
                            }`}
                          >
                            {stage.description}
                          </span>
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Recipient & Shipping Destination (with inline editor) */}
                <div className="p-5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-2xl space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs uppercase tracking-[0.12em] text-[#624B3B]">
                      Storage Location &amp; Delivery Destination
                    </p>
                    <button
                      type="button"
                      onClick={() => openEditSavedOrder(detailSavedOrder)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B85312] hover:underline cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{editingSavedId === detailSavedOrder.id ? 'Close Editor' : 'Edit Details'}</span>
                    </button>
                  </div>

                  {editingSavedId === detailSavedOrder.id ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-[#624B3B] mb-1">
                            Storage Location
                          </label>
                          <input
                            type="text"
                            maxLength={80}
                            value={draftStorageLocation}
                            onChange={(e) => setDraftStorageLocation(e.target.value)}
                            className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#624B3B] mb-1">
                            Payment Method
                          </label>
                          <select
                            value={draftGateway}
                            onChange={(e) => setDraftGateway(e.target.value as PaymentGateway)}
                            className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                          >
                            <option value="Card" className="bg-[#FFFDF9]">Card</option>
                            <option value="GooglePay" className="bg-[#FFFDF9]">Google Pay</option>
                            <option value="ApplePay" className="bg-[#FFFDF9]">Apple Pay</option>
                            <option value="BankWire" className="bg-[#FFFDF9]">Bank Wire</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#624B3B] mb-1">
                            Recipient Full Name
                          </label>
                          <input
                            type="text"
                            value={draftRecipient}
                            onChange={(e) => setDraftRecipient(e.target.value)}
                            placeholder="Recipient name"
                            className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#624B3B] mb-1">
                            Destination Country
                          </label>
                          <select
                            value={draftCountry}
                            onChange={(e) => setDraftCountry(e.target.value)}
                            className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                          >
                            {GLOBAL_DESTINATIONS.map((d) => (
                              <option key={d.name} value={d.name} className="bg-[#FFFDF9]">
                                {d.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#624B3B] mb-1">
                            City / Province
                          </label>
                          <input
                            type="text"
                            value={draftCity}
                            onChange={(e) => setDraftCity(e.target.value)}
                            placeholder="City"
                            className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#624B3B] mb-1">
                            Postal / ZIP Code
                          </label>
                          <input
                            type="text"
                            value={draftPostal}
                            onChange={(e) => setDraftPostal(e.target.value)}
                            placeholder="Postal code"
                            className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-[#624B3B] mb-1">
                            Street Address
                          </label>
                          <input
                            type="text"
                            value={draftAddress}
                            onChange={(e) => setDraftAddress(e.target.value)}
                            placeholder="Street, apartment, or suite number"
                            className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={savingDraftId === detailSavedOrder.id}
                          onClick={() => void handleSaveDraftChanges(detailSavedOrder)}
                          className="px-4 py-2 min-h-[38px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-lg cursor-pointer"
                        >
                          {savingDraftId === detailSavedOrder.id ? 'Saving...' : 'Save Updates'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div>
                        <p className="text-[#624B3B]">Recipient &amp; Address</p>
                        <p className="mt-1 text-[#231108] font-medium">
                          {detailSavedOrder.recipientName || 'Recipient pending'}
                        </p>
                        <p className="text-[#4A3527] mt-0.5 leading-relaxed">
                          {detailSavedOrder.shippingAddress || 'Street address pending'}
                          <br />
                          {detailSavedOrder.shippingCity || 'City pending'}
                          {detailSavedOrder.shippingPostalCode
                            ? `, ${detailSavedOrder.shippingPostalCode}`
                            : ''}
                          <br />
                          <span className="text-[#B85312] font-medium">
                            {detailSavedOrder.shippingCountry}
                          </span>
                        </p>
                      </div>
                      <div>
                        <p className="text-[#624B3B]">Location &amp; Payment</p>
                        <p className="mt-1 text-[#231108]">
                          Storage: <strong>{detailSavedOrder.storageLocation}</strong>
                        </p>
                        <p className="mt-1 text-[#4A3527] flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5 text-[#B85312]" />
                          <span>
                            {detailSavedOrder.paymentBrand}
                            {detailSavedOrder.paymentLast4
                              ? ` •••• ${detailSavedOrder.paymentLast4}`
                              : ''}
                          </span>
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Items & Totals */}
                <div className="p-5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-2xl space-y-4">
                  <p className="text-xs uppercase tracking-[0.12em] text-[#624B3B]">
                    Items Breakdown ({detailSavedOrder.items.length})
                  </p>
                  <div className="divide-y divide-[#DFD3C3]">
                    {detailSavedOrder.items.map((item, idx) => (
                      <div
                        key={`${item.productId}-${idx}`}
                        className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4 text-xs"
                      >
                        <div>
                          <p className="text-sm font-medium text-[#231108]">
                            {item.quantity}× {item.title}
                            {item.variationLabel && (
                              <span className="text-[#B85312]"> ({item.variationLabel})</span>
                            )}
                          </p>
                          <p className="text-[#624B3B] mt-0.5">
                            Origin: {item.originHub} · Unit{' '}
                            {formatMoneyFromUsdCents(item.unitPriceUsdCents, currency)}
                          </p>
                        </div>
                        <p className="font-mono-data text-sm font-semibold text-[#231108] shrink-0">
                          {formatMoneyFromUsdCents(item.unitPriceUsdCents * item.quantity, currency)}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="pt-3 border-t border-[#DFD3C3] space-y-1.5 text-xs">
                    <div className="flex justify-between text-[#624B3B]">
                      <span>Subtotal</span>
                      <span className="font-mono-data">
                        {formatMoneyFromUsdCents(detailSavedOrder.subtotalUsdCents, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#624B3B]">
                      <span>Estimated Shipping</span>
                      <span className="font-mono-data">
                        {formatMoneyFromUsdCents(detailSavedOrder.shippingUsdCents, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-sm font-semibold text-[#231108] pt-1">
                      <span>Total</span>
                      <span className="font-mono-data">
                        {formatMoneyFromUsdCents(detailSavedOrder.totalUsdCents, currency)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              detailPlacedOrder && (
                <div className="p-6 sm:p-8 space-y-6">
                  {/* Modal Header */}
                  <div className="flex items-start justify-between gap-4 pb-5 border-b border-[#DFD3C3]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono-data font-semibold text-[#231108]">
                          {detailPlacedOrder.id}
                        </span>
                        <span className="text-[#7A6252]">·</span>
                        <span className="font-medium text-[#B85312]">
                          {getOrderStatusLabel(detailPlacedOrder.status)}
                        </span>
                        <span className="text-[#7A6252]">·</span>
                        <span className="font-mono-data text-[#4A3527]">
                          {detailPlacedOrder.trackingNumber}
                        </span>
                      </div>
                      <h2 className="mt-1.5 text-2xl font-semibold text-[#231108]">
                        Order Details
                      </h2>
                      <p className="mt-1 text-xs text-[#624B3B]">
                        Placed {formatOrderDate(detailPlacedOrder.createdAt)} ·{' '}
                        {detailPlacedOrder.carrier}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={removingOrderId === detailPlacedOrder.id || clearingAllHistory}
                        onClick={() => void handleOwnerRemoveOrder(detailPlacedOrder)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] bg-[#F5EFE6] border border-[#DFD3C3] hover:border-[#9E2B25] hover:text-[#9E2B25] rounded-xl text-xs font-medium text-[#624B3B] disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>
                          {removingOrderId === detailPlacedOrder.id ? 'Removing...' : 'Remove'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailSelection(null)}
                        aria-label="Close Order Details"
                        className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl text-[#624B3B] hover:text-[#231108] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {detailError && (
                    <div className="p-3.5 bg-[#ECFDF5] border border-[#B85312]/45 rounded-xl text-xs text-[#196432]">
                      {detailError}
                    </div>
                  )}

                  {/* Owner-Only Tracking Number Issuance (2–3 Day Window) */}
                  {isAdmin && (
                    <div className="p-5 bg-[#F5EFE6] border border-[#B85312]/35 rounded-2xl space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs uppercase tracking-[0.12em] text-[#B85312] font-medium">
                            {isPrimaryOwner
                              ? 'Owner Only · Send Tracking Number to Buyer'
                              : 'Tracking Authorization'}
                          </p>
                          <p className="text-xs text-[#624B3B] mt-0.5">
                            {detailPlacedOrder.trackingNumber === 'PENDING'
                              ? formatOrderElapsedDays(detailPlacedOrder.createdAt).label
                              : `Tracking ${detailPlacedOrder.trackingNumber} is active.${
                                  detailPlacedOrder.trackingSentAt
                                    ? ` Sent ${formatOrderDate(detailPlacedOrder.trackingSentAt)}.`
                                    : ''
                                }`}
                          </p>
                        </div>

                        {isPrimaryOwner && (
                          <button
                            type="button"
                            onClick={() => openTrackingComposer(detailPlacedOrder)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#B85312] text-xs font-medium text-[#231108] rounded-xl cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5 text-[#B85312]" />
                            <span>
                              {issuingOrderId === detailPlacedOrder.id
                                ? 'Close Form'
                                : detailPlacedOrder.trackingNumber === 'PENDING'
                                  ? 'Send Tracking Number'
                                  : 'Edit / Re-send Tracking'}
                            </span>
                          </button>
                        )}
                      </div>

                      {!isPrimaryOwner && detailPlacedOrder.trackingNumber === 'PENDING' && (
                        <p className="text-xs text-[#624B3B] flex items-center gap-2">
                          <Lock className="w-4 h-4 text-[#B85312] shrink-0" />
                          <span>
                            Only the primary store owner (ranawasif0039@gmail.com) can issue and send the buyer&apos;s tracking number after 2–3 days.
                          </span>
                        </p>
                      )}

                      {isPrimaryOwner && issuingOrderId === detailPlacedOrder.id && (
                        <div className="space-y-3 pt-2 border-t border-[#DFD3C3]">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] text-[#624B3B] mb-1">
                                Tracking Number
                              </label>
                              <input
                                type="text"
                                value={draftTrackingCode}
                                onChange={(e) => setDraftTrackingCode(e.target.value)}
                                placeholder="MRD-123456"
                                className="w-full px-3 py-2 text-xs font-mono-data text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#624B3B] mb-1">
                                Carrier
                              </label>
                              <input
                                type="text"
                                value={draftCarrier}
                                onChange={(e) => setDraftCarrier(e.target.value)}
                                className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#624B3B] mb-1">
                                Estimated Delivery
                              </label>
                              <input
                                type="text"
                                value={draftTrackingEta}
                                onChange={(e) => setDraftTrackingEta(e.target.value)}
                                className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#624B3B] mb-1">
                              Buyer Dispatch Note
                            </label>
                            <input
                              type="text"
                              maxLength={200}
                              value={draftTrackingNote}
                              onChange={(e) => setDraftTrackingNote(e.target.value)}
                              className="w-full px-3 py-2 text-xs text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl"
                            />
                          </div>
                          <div className="flex flex-wrap justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setDraftTrackingCode(generateTrackingSuggestion())}
                              className="px-3 py-2 text-xs text-[#B85312] hover:underline cursor-pointer"
                            >
                              New Code
                            </button>
                            <button
                              type="button"
                              disabled={sendingTracking}
                              onClick={() => void handleSendTrackingNumber(detailPlacedOrder)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 cursor-pointer"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>
                                {sendingTracking ? 'Sending...' : 'Send Tracking Number'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Buyer Cancel Request Review (Admin / Store Owner) */}
                  {isAdmin && detailPlacedOrder.cancelRequestStatus === 'pending' && (
                    <div className="p-5 bg-[#FDF2EE] border border-[#9E2B25]/35 rounded-2xl space-y-3">
                      <div className="space-y-1">
                        <p className="text-xs uppercase tracking-[0.12em] text-[#9E2B25] font-semibold flex items-center gap-1.5">
                          <XCircle className="w-4 h-4 shrink-0" />
                          <span>Buyer Cancel Request Pending</span>
                        </p>
                        <p className="text-xs text-[#231108]">
                          {detailPlacedOrder.cancelRequestReason
                            ? `Reason: "${detailPlacedOrder.cancelRequestReason}"`
                            : 'No reason provided by the buyer.'}
                        </p>
                        {detailPlacedOrder.cancelRequestedAt ? (
                          <p className="text-[11px] text-[#624B3B]">
                            Requested {formatOrderDate(detailPlacedOrder.cancelRequestedAt)}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={resolvingCancelOrderId === detailPlacedOrder.id}
                          onClick={() =>
                            void handleResolveCancelRequest(detailPlacedOrder, 'approved')
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#9E2B25] text-white text-xs font-semibold rounded-xl hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>
                            {resolvingCancelOrderId === detailPlacedOrder.id
                              ? 'Updating...'
                              : 'Approve & Cancel Order'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={resolvingCancelOrderId === detailPlacedOrder.id}
                          onClick={() =>
                            void handleResolveCancelRequest(detailPlacedOrder, 'declined')
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#231108] text-xs font-medium text-[#231108] rounded-xl disabled:opacity-50 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Decline Request</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {isAdmin &&
                    (detailPlacedOrder.cancelRequestStatus === 'approved' ||
                      detailPlacedOrder.cancelRequestStatus === 'declined') && (
                      <div
                        className={`p-4 rounded-2xl border text-xs ${
                          detailPlacedOrder.cancelRequestStatus === 'approved'
                            ? 'bg-[#FDF2EE] border-[#9E2B25]/30 text-[#9E2B25]'
                            : 'bg-[#F5EFE6] border-[#DFD3C3] text-[#624B3B]'
                        }`}
                      >
                        Cancel request {detailPlacedOrder.cancelRequestStatus}
                        {detailPlacedOrder.cancelResolvedAt
                          ? ` on ${formatOrderDate(detailPlacedOrder.cancelResolvedAt)}`
                          : ''}
                        {detailPlacedOrder.cancelResolvedByEmail
                          ? ` by ${detailPlacedOrder.cancelResolvedByEmail}`
                          : ''}
                        .
                      </div>
                    )}

                  {/* Assign / Move Order Stage Controls */}
                  {isAdmin && (
                    <div className="p-5 bg-[#F5EFE6] border border-[#B85312]/35 rounded-2xl space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs uppercase tracking-[0.12em] text-[#B85312] font-medium">
                            Add / Move Order Stage
                          </p>
                          <p className="text-xs text-[#624B3B] mt-0.5">
                            Move this order to Not Placed, Dispatched, In Transit, or Delivered anytime — even without sending a tracking number.
                          </p>
                        </div>
                        <span className="text-xs font-mono-data text-[#231108]">
                          Current: {getOrderStatusLabel(detailPlacedOrder.status)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {DIRECT_STAGES.map((stage) => {
                          const currentBucket = getOrderDirectBucket(detailPlacedOrder.status);
                          const isCurrent =
                            (stage.key === 'not_placed' &&
                              detailPlacedOrder.status === 'not_placed') ||
                            (stage.key === 'dispatched' &&
                              detailPlacedOrder.status === 'dispatched') ||
                            (stage.key === 'in_transit' &&
                              detailPlacedOrder.status === 'in_transit') ||
                            (stage.key === 'delivered' &&
                              detailPlacedOrder.status === 'delivered');
                          const isInBucket = currentBucket === stage.key;

                          return (
                            <button
                              key={stage.key}
                              type="button"
                              disabled={
                                advancingOrderId === detailPlacedOrder.id ||
                                isCurrent
                              }
                              onClick={() => void handleSetOrderStage(detailPlacedOrder, stage.key)}
                              className={`p-3.5 min-h-[54px] text-left rounded-xl border transition-all cursor-pointer disabled:opacity-50 disabled:cursor-default ${
                                isCurrent
                                  ? 'bg-[#B85312] text-white border-[#B85312]'
                                  : isInBucket
                                    ? 'bg-[#EDE3D4] text-[#231108] border-[#B85312]/70 hover:border-[#B85312]'
                                    : 'bg-[#FFFDF9] text-[#231108] border-[#D4C5B2] hover:border-[#B85312]'
                              }`}
                            >
                              <span className="flex items-center justify-between gap-2 text-xs font-semibold">
                                <span>
                                  {advancingOrderId === detailPlacedOrder.id
                                    ? 'Updating...'
                                    : isCurrent
                                      ? `In ${stage.label}`
                                      : stage.placedAction}
                                </span>
                                {isCurrent ? (
                                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                                ) : (
                                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                                )}
                              </span>
                              <span
                                className={`mt-1 block text-[11px] leading-snug ${
                                  isCurrent ? 'text-white/90' : 'text-[#624B3B]'
                                }`}
                              >
                                {stage.description}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {(isOrderDispatchedStatus(detailPlacedOrder.status) ||
                        detailPlacedOrder.status === 'delivered') && (
                        <div className="pt-3 border-t border-[#DFD3C3] flex flex-wrap items-center justify-between gap-2.5">
                          <p className="text-xs text-[#4A3527]">
                            The buyer sees this status live on their Orders page. You can also send a direct update:
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={buildBuyerDispatchMailto(detailPlacedOrder)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-[#1F7A3E] text-white text-xs font-semibold rounded-xl hover:bg-[#196432] cursor-pointer"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              <span>Email Buyer</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => void handleCopyDispatchMessage(detailPlacedOrder)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-[#FFFDF9] border border-[#D4C5B2] hover:border-[#B85312] text-[#231108] text-xs font-semibold rounded-xl cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>
                                {copiedDispatchOrderId === detailPlacedOrder.id
                                  ? 'Copied!'
                                  : 'Copy Update'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Recipient, Payment & Tracking Summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-2xl text-xs">
                    <div>
                      <p className="uppercase tracking-[0.1em] text-[#624B3B]">
                        Recipient &amp; Destination
                      </p>
                      <p className="mt-1.5 text-sm font-semibold text-[#231108]">
                        {detailPlacedOrder.recipientName}
                      </p>
                      <p className="text-[#624B3B]">{detailPlacedOrder.buyerEmail}</p>
                      <p className="mt-2 text-[#4A3527] leading-relaxed">
                        {detailPlacedOrder.shippingAddress}
                        <br />
                        {detailPlacedOrder.shippingCity}, {detailPlacedOrder.shippingPostalCode}
                        <br />
                        <span className="font-medium text-[#B85312]">
                          {detailPlacedOrder.shippingCountry}
                        </span>
                      </p>
                    </div>

                    <div>
                      <p className="uppercase tracking-[0.1em] text-[#624B3B]">
                        Payment &amp; Tracking
                      </p>
                      <p className="mt-1.5 text-sm text-[#231108] flex items-center gap-1.5">
                        <CreditCard className="w-4 h-4 text-[#B85312]" />
                        <span>
                          {detailPlacedOrder.paymentBrand} •••• {detailPlacedOrder.paymentLast4}
                        </span>
                      </p>
                      <p className="mt-2 text-[#4A3527]">
                        Courier: <strong className="text-[#231108]">{detailPlacedOrder.carrier}</strong>
                      </p>
                      <p className="mt-1 text-[#4A3527]">
                        Tracking:{' '}
                        <span className="font-mono-data text-[#231108]">
                          {detailPlacedOrder.trackingNumber === 'PENDING'
                            ? 'Pending (Owner sends in 2–3 days)'
                            : detailPlacedOrder.trackingNumber}
                        </span>
                      </p>
                      {detailPlacedOrder.trackingNumber !== 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => {
                            void lookupShipment(detailPlacedOrder.trackingNumber);
                            setDetailSelection(null);
                          }}
                          className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-[#B85312] hover:underline cursor-pointer"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>Open Live Milestone Timeline</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Items & Totals */}
                  <div className="p-5 bg-[#F5EFE6] border border-[#DFD3C3] rounded-2xl space-y-4">
                    <p className="text-xs uppercase tracking-[0.12em] text-[#624B3B]">
                      Items Breakdown ({detailPlacedOrder.items.length})
                    </p>
                    <div className="divide-y divide-[#DFD3C3]">
                      {detailPlacedOrder.items.map((item, idx) => (
                        <div
                          key={`${item.productId}-${idx}`}
                          className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4 text-xs"
                        >
                          <div>
                            <p className="text-sm font-medium text-[#231108]">
                              {item.quantity}× {item.title}
                              {item.variationLabel && (
                                <span className="text-[#B85312]"> ({item.variationLabel})</span>
                              )}
                            </p>
                            <p className="text-[#624B3B] mt-0.5">
                              Origin: {item.originHub} · Unit{' '}
                              {formatMoneyFromUsdCents(item.unitPriceUsdCents, currency)}
                            </p>
                          </div>
                          <p className="font-mono-data text-sm font-semibold text-[#231108] shrink-0">
                            {formatMoneyFromUsdCents(
                              item.unitPriceUsdCents * item.quantity,
                              currency
                            )}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="pt-3 border-t border-[#DFD3C3] space-y-1.5 text-xs">
                      <div className="flex justify-between text-[#624B3B]">
                        <span>Subtotal</span>
                        <span className="font-mono-data">
                          {formatMoneyFromUsdCents(detailPlacedOrder.subtotalUsdCents, currency)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#624B3B]">
                        <span>Global Shipping</span>
                        <span className="font-mono-data">
                          {formatMoneyFromUsdCents(detailPlacedOrder.shippingUsdCents, currency)}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm font-semibold text-[#231108] pt-1">
                        <span>Total ({detailPlacedOrder.currency} checkout)</span>
                        <span className="font-mono-data">
                          {formatMoneyFromUsdCents(detailPlacedOrder.totalUsdCents, currency)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </section>
  );
}

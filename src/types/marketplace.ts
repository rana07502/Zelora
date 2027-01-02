export type CurrencyCode =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'JPY'
  | 'CAD'
  | 'AUD'
  | 'PKR'
  | 'AED'
  | 'SGD'
  | 'CHF';

export type ProductCategory =
  | 'Lighting'
  | 'Audio'
  | 'Horology'
  | 'Ceramics'
  | 'Travel Carry'
  | 'Home Objects';

export type OrderStatus =
  | 'not_placed'
  | 'order_placed'
  | 'dispatched'
  | 'export_customs'
  | 'in_transit'
  | 'import_customs'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type CardBrand = 'Visa' | 'Mastercard' | 'Amex' | 'Discover' | 'UnionPay';
export type PaymentGateway = 'Card' | 'GooglePay' | 'ApplePay' | 'BankWire';
export type FeedbackTopic =
  | 'Shopping Experience'
  | 'Multi-Currency & Payments'
  | 'Global Shipping'
  | 'Vendor Tools'
  | 'Feature Suggestion';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  preferredCurrency: CurrencyCode;
  defaultCountry?: string;
  defaultCity?: string;
  defaultAddress?: string;
  defaultPostalCode?: string;
  contactNumber?: string;
  gmailVerified?: boolean;
  verifiedEmail?: string;
  role: 'customer' | 'vendor' | 'admin';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SavedPaymentMethod {
  id: string;
  ownerId: string;
  cardholderName: string;
  brand: CardBrand;
  last4: string;
  expMonth: number;
  expYear: number;
  billingCountry: string;
  tokenRef: string;
  isDefault: boolean;
  createdAt?: unknown;
}

export interface PayoutMethod {
  id: string;
  ownerId: string;
  holderName: string;
  brand: CardBrand;
  last4: string;
  settlementCurrency: CurrencyCode;
  billingCountry: string;
  tokenRef: string;
  isDefault: boolean;
  createdAt?: unknown;
}

export interface VendorProfile {
  id: string;
  ownerId: string;
  storeName: string;
  originCountry: string;
  originCity: string;
  specialty: string;
  verified: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductSpec {
  label: string;
  value: string;
}

export interface Product {
  id: string;
  vendorId: string;
  vendorName: string;
  title: string;
  category: ProductCategory;
  description: string;
  priceUsdCents: number;
  originCountry: string;
  originCity: string;
  shippingWeightKg: number;
  stock: number;
  imageUrl: string;
  visualVariant: string;
  tags: string[];
  ratingAvg: number;
  reviewCount: number;
  featured: boolean;
  status: 'active' | 'archived';
  variationCount?: number;
  variationLabels?: string[];
  specs?: ProductSpec[];
  persistedInFirestore?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductVariation {
  id: string;
  productId: string;
  ownerId: string;
  label: string;
  priceUsdCents: number;
  stock: number;
  imageUrl: string;
  order: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductPhoto {
  id: string;
  productId: string;
  ownerId: string;
  url: string;
  order: number;
  createdAt?: unknown;
}

export interface ProductReview {
  id: string;
  productId: string;
  authorId: string;
  authorName: string;
  rating: number;
  title: string;
  comment: string;
  verifiedPurchase: boolean;
  helpfulCount: number;
  orderId?: string;
  createdAtIso?: string;
  createdAt?: unknown;
}

export interface OrderItem {
  productId: string;
  title: string;
  variationId?: string;
  variationLabel?: string;
  vendorId: string;
  vendorName: string;
  originHub: string;
  quantity: number;
  unitPriceUsdCents: number;
}

export interface OrderRecord {
  id: string;
  buyerId: string;
  buyerEmail: string;
  recipientName: string;
  shippingCountry: string;
  shippingCity: string;
  shippingAddress: string;
  shippingPostalCode: string;
  items: OrderItem[];
  vendorIds: string[];
  currency: CurrencyCode;
  subtotalUsdCents: number;
  shippingUsdCents: number;
  totalUsdCents: number;
  paymentGateway: PaymentGateway;
  paymentBrand: string;
  paymentLast4: string;
  trackingNumber: string;
  carrier: string;
  status: OrderStatus;
  trackingSentAt?: unknown;
  trackingSentByEmail?: string;
  cancelRequestStatus?: 'pending' | 'approved' | 'declined';
  cancelRequestReason?: string;
  cancelRequestedAt?: unknown;
  cancelResolvedAt?: unknown;
  cancelResolvedByEmail?: string;
  buyerHidden?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SavedOrder {
  id: string;
  ownerId: string;
  ownerEmail: string;
  storageLocation: string;
  recipientName: string;
  shippingCountry: string;
  shippingCity: string;
  shippingAddress: string;
  shippingPostalCode: string;
  items: OrderItem[];
  vendorIds: string[];
  currency: CurrencyCode;
  subtotalUsdCents: number;
  shippingUsdCents: number;
  totalUsdCents: number;
  paymentGateway: PaymentGateway;
  paymentBrand: string;
  paymentLast4: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ShipmentEvent {
  status: OrderStatus;
  location: string;
  note: string;
  timestampIso: string;
}

export interface ShipmentRecord {
  trackingNumber: string;
  orderId: string;
  buyerId: string;
  vendorIds: string[];
  carrier: string;
  originHub: string;
  destinationRegion: string;
  estimatedDelivery: string;
  status: OrderStatus;
  events: ShipmentEvent[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebsiteFeedback {
  id: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  topic: FeedbackTopic;
  rating: number;
  message: string;
  orderId?: string;
  status: 'new' | 'reviewed';
  createdAt?: unknown;
}

export interface CartItem {
  product: Product;
  variation?: ProductVariation;
  quantity: number;
}

export interface E2eePublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

export interface ChatPublicKeyRecord {
  uid: string;
  displayName: string;
  roleLabel: 'buyer' | 'seller';
  publicKeyJwk: E2eePublicJwk;
  fingerprint: string;
  updatedAt?: unknown;
}

export interface ConversationRecord {
  id: string;
  buyerId: string;
  buyerName: string;
  sellerId: string;
  sellerName: string;
  lastProductId?: string;
  lastProductTitle?: string;
  lastSenderId?: string;
  lastCiphertext?: string;
  lastIv?: string;
  lastSenderPubJwk?: E2eePublicJwk;
  lastRecipientPubJwk?: E2eePublicJwk;
  lastSenderFingerprint?: string;
  lastRecipientFingerprint?: string;
  messageCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EncryptedMessageRecord {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  ciphertext: string;
  iv: string;
  senderPubJwk: E2eePublicJwk;
  recipientPubJwk: E2eePublicJwk;
  senderFingerprint: string;
  recipientFingerprint: string;
  productId?: string;
  productTitle?: string;
  createdAt?: unknown;
}

export interface DecryptedChatMessage {
  id: string;
  senderId: string;
  recipientId: string;
  text: string;
  decryptionError?: string;
  productId?: string;
  productTitle?: string;
  createdAtMs: number;
  senderFingerprint: string;
}

export interface ChatLaunchTarget {
  sellerId: string;
  sellerName: string;
  productId?: string;
  productTitle?: string;
}

export interface AdminGrant {
  uid: string;
  email: string;
  displayName: string;
  grantedVia: 'creator_passcode' | 'owner_grant';
  passcodeDigest: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CreatorPasscodeConfig {
  passcodeHash: string;
  enabled: boolean;
  updatedByUid: string;
  updatedByEmail: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CreatorStudioStatus {
  passcodeEnabled: boolean;
  updatedAt?: unknown;
}


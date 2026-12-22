/**
 * Security Rule Verification Suite — Meridian Global Marketplace
 * Documents the 12 adversarial payloads from security_spec.md and validates
 * static rule invariants enforced by firestore.rules.
 */

export const dirtyDozenPayloads = [
  {
    name: '1. Self-Admin Escalation',
    target: '/users/attacker_uid',
    operation: 'create',
    payload: { uid: 'attacker_uid', email: 'attacker@example.com', displayName: 'Attacker', preferredCurrency: 'USD', role: 'admin' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '2. Shadow Field Injection on Product',
    target: '/products/prod_1',
    operation: 'create',
    payload: { title: 'Test', isSuperFeatured: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '3. Cross-User Payment Card Read',
    target: '/users/victim_uid/paymentMethods/card_1',
    operation: 'get',
    actorUid: 'attacker_uid',
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '4. Full PAN Storage Attempt',
    target: '/users/u1/paymentMethods/card_1',
    operation: 'create',
    payload: { last4: '4242424242424242' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '5. Unscoped Order Collection Scrape',
    target: '/orders',
    operation: 'list',
    actorUid: 'customer_uid',
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '6. Vendor Spoofing on Product Create',
    target: '/products/prod_spoof',
    operation: 'create',
    actorUid: 'attacker_uid',
    payload: { vendorId: 'victim_vendor_uid' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '7. Self-Verify Vendor Storefront',
    target: '/vendors/u1',
    operation: 'update',
    actorUid: 'u1',
    payload: { verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '8. Post-Delivery Order Status Tampering',
    target: '/orders/order_delivered',
    operation: 'update',
    actorUid: 'vendor_uid',
    payload: { status: 'order_placed' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '9. Client Timestamp Forgery',
    target: '/feedback/fb_1',
    operation: 'create',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '10. Orphaned Shipment Creation Without Order',
    target: '/shipments/MRD_FAKE_01',
    operation: 'create',
    payload: { orderId: 'nonexistent_order' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '11. Oversized Document ID Poisoning',
    target: `/products/${'a'.repeat(160)}`,
    operation: 'create',
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    name: '12. Unverified Email Write Rejection',
    target: '/feedback/fb_unverified',
    operation: 'create',
    emailVerified: false,
    expectedResult: 'PERMISSION_DENIED',
  },
] as const;

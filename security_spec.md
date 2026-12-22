# Security Specification & TDD Plan — Meridian Marketplace

## 1. Core Data Invariants
1. **PII Isolation**: User emails, shipping addresses, postal codes, and saved payment card tokens are never readable by other non-admin users. `/users/{userId}` is readable only by owner or admin; `/users/{userId}/paymentMethods/{cardId}` is readable/writable strictly by `userId` alone.
2. **Payment Card Safety**: Raw 16-digit PANs and CVCs are never stored. `last4` strictly matches `^[0-9]{4}$` and `tokenRef` matches `^tok_[a-zA-Z0-9_\-]+$`.
3. **Role Integrity**: Users cannot self-assign `role: "admin"` or `role: "vendor"` on `/users/{userId}` or `verified: true` on `/vendors/{vendorId}`. Only the verified platform admin (`ranawasif0039@gmail.com` or `/admins/{uid}`) may grant admin/verified vendor privileges.
4. **Vendor Ownership**: A product under `/products/{productId}` can only be created or edited by the vendor matching `vendorId == request.auth.uid` (when a `/vendors/{uid}` profile exists) or by an admin. Customers cannot alter prices, titles, or vendor ownership; only bounded positive stock decrements during purchase are permitted on stock-only updates.
5. **Order & Shipment Atomicity**: Every `/shipments/{trackingNumber}` created by a buyer must correspond to an `/orders/{orderId}` created in the same batch (`existsAfter`), and `buyerId` must equal `request.auth.uid`.
6. **Terminal State Locking**: Orders and shipments that reach `delivered` or `cancelled` are immutable to non-admins.
7. **Server Timestamps**: All `createdAt` and `updatedAt` fields must equal `request.time`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-Admin Escalation**: `set(/users/attacker, { ..., role: "admin" })` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection**: `set(/products/p1, { ..., isSuperFeatured: true })` -> `PERMISSION_DENIED`.
3. **Cross-User Card Read**: `get(/users/victim/paymentMethods/c1)` as `attacker` -> `PERMISSION_DENIED`.
4. **Full PAN Storage**: `set(/users/u1/paymentMethods/c1, { ..., last4: "4242424242424242" })` -> `PERMISSION_DENIED`.
5. **Cross-Tenant Order Listing**: `list(/orders)` without `where("buyerId", "==", uid)` as customer -> `PERMISSION_DENIED`.
6. **Vendor Spoofing on Product**: `create(/products/p2, { vendorId: "victimVendor", ... })` -> `PERMISSION_DENIED`.
7. **Self-Verify Vendor**: `update(/vendors/u1, { verified: true })` as owner -> `PERMISSION_DENIED`.
8. **Post-Delivery Order Tampering**: `update(/orders/o1, { status: "order_placed" })` when `status == "delivered"` -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: `create(/feedback/f1, { ..., createdAt: "2020-01-01T00:00:00Z" })` -> `PERMISSION_DENIED`.
10. **Orphaned Shipment Creation**: `create(/shipments/MRD-FAKE, { orderId: "nonexistent", ... })` without batch order -> `PERMISSION_DENIED`.
11. **Oversized ID Poisoning**: `create(/products/<150-char-id>, ...)` -> `PERMISSION_DENIED`.
12. **Unverified Email Write**: `create(/feedback/f2, ...)` with `email_verified: false` -> `PERMISSION_DENIED`.

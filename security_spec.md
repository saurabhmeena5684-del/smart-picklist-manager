# Security Specification — Picklist SKU Matcher

## 1. Data Invariants

1. **Ownership & Verified Identity**: Only signed-in users with `request.auth.token.email_verified == true` may create, update, or delete picklists or picklist items, and `ownerId` must always equal `request.auth.uid`.
2. **48-Hour Expiry Window**: Every picklist and item must have `createdAt == request.time` and `expiresAt` strictly between `request.time` and `request.time + 48h + 2m`. Unauthenticated phone viewers may only read a picklist or its items when they possess the exact unguessable `picklistId` AND `resource.data.expiresAt > request.time`.
3. **Zero PII Exposure**: Picklist documents and items never store emails, phone numbers, addresses, or OAuth tokens.
4. **Master Gate Relational Integrity**: Subcollection items under `/picklists/{picklistId}/items/{itemId}` cannot be created, updated, or deleted unless the parent `/picklists/{picklistId}` exists and belongs to `request.auth.uid`, and `item.picklistId == picklistId`.
5. **Query Isolation**: Listing `/picklists` is restricted strictly to `resource.data.ownerId == request.auth.uid`; nobody can enumerate another user's picklist history.
6. **Strict Schema & Bounds**: Every document write validates exact required + allowed keys (`hasAll` + `hasOnly`), field types, string max lengths, numeric ranges, and regex-validated IDs (`^[a-zA-Z0-9_\-]+$`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)

1. **Identity Spoofing on Create**: Creating `/picklists/abc123` with `ownerId: "victim_uid"` while authenticated as `"attacker_uid"`.
2. **Shadow Field Injection**: Creating `/picklists/abc123` with valid fields plus ghost key `isAdmin: true`.
3. **Unverified Email Write**: Creating `/picklists/abc123` with `request.auth.token.email_verified == false`.
4. **48-Hour Expiry Bypass**: Creating `/picklists/abc123` with `expiresAt` set 30 days in the future (`request.time + 720h`).
5. **Client Backdated Timestamp**: Creating `/picklists/abc123` with `createdAt` in the past instead of `request.time`.
6. **ID Poisoning**: Creating `/picklists/` with a 200-char or invalid-character document ID (`"../../admin"`).
7. **Cross-Tenant History Enumeration**: Listing `/picklists` without `where('ownerId', '==', auth.uid)` or querying another user's `ownerId`.
8. **Expired Share Link Read**: Unauthenticated `get` on `/picklists/abc123` or `list` on `/picklists/abc123/items` after `expiresAt <= request.time`.
9. **Orphaned Item Creation**: Creating `/picklists/nonexistent/items/item_1` when parent picklist does not exist.
10. **Cross-Owner Subcollection Hijack**: Creating or deleting `/picklists/victimPicklist/items/item_1` as a different user.
11. **Immutable Field Mutation**: Updating `/picklists/abc123` to modify `ownerId`, `createdAt`, `expiresAt`, or `fileName`.
12. **Value Poisoning on Allowed Update Field**: Updating `/picklists/abc123` with `matchedCount: "999999"` (string instead of integer) or `matchedCount: 9999999` (out of range).

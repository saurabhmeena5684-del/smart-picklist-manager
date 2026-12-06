# Security Specification — Picklist SKU Matcher

## 1. Data Invariants

1. **Ownership & Verified Identity**: Only signed-in users with `request.auth.token.email_verified == true` may create, update, or delete picklists, picklist chunks, or synced Drive folder indexes, and `ownerId` must always equal `request.auth.uid`.
2. **48-Hour Expiry Window**: Every picklist and chunk must have `createdAt == request.time` and `expiresAt` strictly between `request.time` and `request.time + 48h + 2m`. Unauthenticated phone viewers may only `get` a picklist or its deterministic chunks (`chunk_0..N`) when they possess the exact unguessable `picklistId` AND `resource.data.expiresAt > request.time`.
3. **Zero PII Exposure**: Picklist documents, chunks, and Drive folder indexes never store emails, phone numbers, addresses, or OAuth tokens.
4. **Master Gate Relational Integrity**: Subcollection chunks under `/picklists/{picklistId}/chunks/{chunkId}` and `/driveFolders/{folderId}/chunks/{chunkId}` cannot be created, updated, or deleted unless the parent document exists and belongs to `request.auth.uid`, and parent ID matches the path variable.
5. **Query Isolation & No Enumeration**: Listing `/picklists` is restricted strictly to `resource.data.ownerId == request.auth.uid`. Listing `/driveFolders`, `/driveFolders/{folderId}/chunks`, and `/picklists/{picklistId}/chunks` is strictly denied (`allow list: if false`).
6. **Strict Schema & Bounds**: Every document write validates exact required + allowed keys (`hasAll` + `hasOnly`), field types, string max lengths, numeric ranges, array bounds, and regex-validated IDs (`^[a-zA-Z0-9_\-]+$`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)

1. **Identity Spoofing on Create**: Creating `/picklists/abc123` or `/driveFolders/folder1` with `ownerId: "victim_uid"` while authenticated as `"attacker_uid"`.
2. **Shadow Field Injection**: Creating `/picklists/abc123` or `/driveFolders/folder1` with valid fields plus ghost key `isAdmin: true`.
3. **Unverified Email Write**: Creating `/picklists/abc123` or `/driveFolders/folder1` with `request.auth.token.email_verified == false`.
4. **48-Hour Expiry Bypass**: Creating `/picklists/abc123` with `expiresAt` set 30 days in the future (`request.time + 720h`).
5. **Client Backdated Timestamp**: Creating `/picklists/abc123` or `/driveFolders/folder1` with `createdAt` in the past instead of `request.time`.
6. **ID Poisoning**: Creating `/picklists/` or `/driveFolders/` with a 200-char or invalid-character document ID (`"../../admin"`).
7. **Cross-Tenant Enumeration**: Listing `/picklists` without `where('ownerId', '==', auth.uid)` or listing `/driveFolders` to scrape all synced folder IDs.
8. **Expired Share Link Read**: Unauthenticated `get` on `/picklists/abc123` or `/picklists/abc123/chunks/chunk_0` after `expiresAt <= request.time`.
9. **Orphaned Chunk Creation**: Creating `/driveFolders/nonexistent/chunks/chunk_0` when parent DriveFolder does not exist.
10. **Cross-Owner Subcollection Hijack**: Creating, updating, or deleting `/driveFolders/victimFolder/chunks/chunk_0` or `/picklists/victimPicklist/chunks/chunk_0` as a different user.
11. **Immutable Field Mutation**: Updating `/driveFolders/folder1` to modify `ownerId`, `folderId`, or `createdAt`.
12. **Value Poisoning on Allowed Update Field**: Updating `/driveFolders/folder1/chunks/chunk_0` with `files` containing 250 items (> 200 limit) or a non-map element.

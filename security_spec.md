# Security Specification — 灵动纪 OrbNote

## 1. Data Invariants
1. **Strict Owner Isolation**: Every user profile (`/users/{userId}`) and every subcollection document (`alarms`, `schedules`, `notes`) can only be read, listed, created, updated, or deleted by the verified authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **Master Gate Relational Sync**: No alarm, schedule, or note may be created or updated unless the parent `/users/{userId}` document exists.
3. **Immutable Ownership & Timestamps**: `uid` / `ownerId` and `createdAt` can never be modified after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
4. **Strict Schema & Volumetric Bounds**: All strings enforce exact `.size()` bounds matching `firebase-blueprint.json`; `checklist` array is strictly bounded (`<= 15` items, first item validated as `string` when non-empty); all document IDs match `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
5. **No Shadow Fields**: Create uses `hasAll` + `hasOnly`; update uses named Action branches with explicit `affectedKeys().hasOnly(...)` and always runs `isValid[Entity](incoming())`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/users/alice/alarms/a1` when `request.auth == null`.
2. **Unverified Email Spoofing**: Writing `/users/alice` with `request.auth.uid == "alice"` and `email_verified: false`.
3. **Cross-Tenant Read (PII/Data Leak)**: Authenticated user `bob` reading `/users/alice` or `/users/alice/notes/n1`.
4. **Identity Spoofing on Create**: User `alice` creating `/users/alice/alarms/a1` with `ownerId: "bob"`.
5. **Shadow Field Injection on Create**: Creating an alarm with an extra ghost field `{ ..., isAdmin: true }`.
6. **Shadow Field Injection on Update**: Updating a note with `{ title: "Hi", ghostField: 123, updatedAt: request.time }`.
7. **Immutable Field Tampering**: Updating `createdAt` or `ownerId` on an existing schedule event.
8. **Client-Forged Timestamp**: Creating an alarm with `createdAt: Timestamp(2020-01-01)` instead of `request.time`.
9. **Path ID Poisoning**: Creating `/users/alice/notes/invalid$$id` or a 200-character document ID.
10. **Denial-of-Wallet String Overflow**: Creating a note with a 5,000-character `content` (limit 2,000).
11. **Array Poisoning**: Creating a note with `checklist` of 20 items (limit 15) or `checklist: [12345]`.
12. **Orphaned Subcollection Write**: Creating `/users/alice/alarms/a1` when parent `/users/alice` does not exist.

/**
 * Security Rules Specification Verification Suite (Dirty Dozen Test Cases)
 * Mirrors security_spec.md invariants against firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
  enforcedBy: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Read',
    path: '/users/alice/alarms/alarm_1',
    operation: 'get',
    auth: null,
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isOwner(userId) -> isVerified() -> isSignedIn()',
  },
  {
    id: 2,
    name: 'Unverified Email Spoofing',
    path: '/users/alice',
    operation: 'create',
    auth: { uid: 'alice', email_verified: false },
    payload: { uid: 'alice', themeId: 'frost', defaultLeadMinutes: 15 },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isVerified() mandates request.auth.token.email_verified == true',
  },
  {
    id: 3,
    name: 'Cross-Tenant Read',
    path: '/users/alice/notes/note_1',
    operation: 'get',
    auth: { uid: 'bob', email_verified: true },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isOwner(userId) checks request.auth.uid == userId',
  },
  {
    id: 4,
    name: 'Identity Spoofing on Create',
    path: '/users/alice/alarms/alarm_2',
    operation: 'create',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'bob', title: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isValidVoiceAlarm enforces data.ownerId == request.auth.uid',
  },
  {
    id: 5,
    name: 'Shadow Field Injection on Create',
    path: '/users/alice/alarms/alarm_3',
    operation: 'create',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', title: 'Meeting', isAdmin: true },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isValidVoiceAlarm data.keys().hasOnly(...)',
  },
  {
    id: 6,
    name: 'Shadow Field Injection on Update',
    path: '/users/alice/notes/note_1',
    operation: 'update',
    auth: { uid: 'alice', email_verified: true },
    payload: { title: 'Edited', ghostField: 123 },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isValidSmartNote + affectedKeys().hasOnly(...)',
  },
  {
    id: 7,
    name: 'Immutable Field Tampering',
    path: '/users/alice/schedules/sched_1',
    operation: 'update',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'bob', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().ownerId == existing().ownerId && incoming().createdAt == existing().createdAt',
  },
  {
    id: 8,
    name: 'Client-Forged Timestamp',
    path: '/users/alice/alarms/alarm_4',
    operation: 'create',
    auth: { uid: 'alice', email_verified: true },
    payload: { createdAt: '2020-01-01T00:00:00Z', updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().createdAt == request.time && incoming().updatedAt == request.time',
  },
  {
    id: 9,
    name: 'Path ID Poisoning',
    path: '/users/alice/notes/bad$$id',
    operation: 'create',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', title: 'Bad ID' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isValidId(noteId) enforces ^[a-zA-Z0-9_\\-]+$ and <= 128 chars',
  },
  {
    id: 10,
    name: 'Denial-of-Wallet String Overflow',
    path: '/users/alice/notes/note_big',
    operation: 'create',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', title: 'Big', content: 'x'.repeat(5000) },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isValidSmartNote enforces data.content.size() <= 2000',
  },
  {
    id: 11,
    name: 'Array Poisoning',
    path: '/users/alice/notes/note_arr',
    operation: 'create',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'alice', title: 'Arr', checklist: [12345] },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isValidSmartNote enforces checklist.size() <= 15 && checklist[0] is string',
  },
  {
    id: 12,
    name: 'Orphaned Subcollection Write',
    path: '/users/ghost_user/alarms/alarm_orphan',
    operation: 'create',
    auth: { uid: 'ghost_user', email_verified: true },
    payload: { ownerId: 'ghost_user', title: 'Orphan' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'Master Gate userExists(userId) requires parent /users/{userId}',
  },
];

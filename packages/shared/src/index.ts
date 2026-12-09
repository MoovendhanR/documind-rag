// Contract shared by the API and the web app: one source of truth for request shapes,
// roles and permissions, so the UI can't drift from what the server enforces.
import { z } from 'zod';

export const ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'chat:ask',
  'documents:read',
  'documents:write',
  'documents:delete',
  'answers:review',
  'members:manage',
  'audit:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// Each role includes everything the role below it can do.
const VIEWER: Permission[] = ['chat:ask', 'documents:read'];
const MEMBER: Permission[] = [...VIEWER, 'documents:write'];
const ADMIN: Permission[] = [...MEMBER, 'documents:delete', 'answers:review', 'members:manage', 'audit:read'];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  viewer: VIEWER,
  member: MEMBER,
  admin: ADMIN,
  owner: ADMIN,
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(128),
  workspaceName: z.string().trim().min(2).max(80),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export const googleLoginSchema = z.object({
  credential: z.string().min(20),
  workspaceName: z.string().trim().min(2).max(80).optional(),
});

export const askSchema = z.object({
  question: z.string().trim().min(3).max(2000),
  documentIds: z.array(z.string().uuid()).max(20).optional(),
});
export type AskInput = z.infer<typeof askSchema>;

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(ROLES).exclude(['owner']),
});

export const updateMemberSchema = z.object({
  role: z.enum(ROLES).exclude(['owner']),
});

export const reviewSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export const DOCUMENT_STATUSES = ['queued', 'processing', 'ready', 'failed'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const ANSWER_STATUSES = ['auto_approved', 'pending_review', 'approved', 'rejected'] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  tenantId: string;
  tenantName: string;
  role: Role;
}

export interface DocumentDto {
  id: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: DocumentStatus;
  error: string | null;
  chunkCount: number;
  uploadedBy: string;
  createdAt: string;
}

export interface Citation {
  /** 1-based number the model uses in its answer, e.g. [2]. */
  ref: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  page: number | null;
  snippet: string;
}

export interface AnswerDto {
  id: string;
  question: string;
  answer: string;
  citations: Citation[];
  confidence: number;
  status: AnswerStatus;
  askedBy: string;
  reviewedBy: string | null;
  reviewNote: string | null;
  createdAt: string;
}

export interface AuditLogDto {
  id: string;
  actor: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/** Events sent over the /api/chat Server-Sent Events stream, in order: sources, token*, done | error. */
export type ChatEvent =
  | { type: 'sources'; citations: Citation[] }
  | { type: 'token'; text: string }
  | { type: 'done'; answerId: string; confidence: number; status: AnswerStatus }
  | { type: 'error'; message: string };

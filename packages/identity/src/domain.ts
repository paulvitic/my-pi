/**
 * Core domain types for user identity and authentication.
 */

export interface User {
  id: string;
  displayName: string;
  createdAt: Date;
}

export interface PasskeyCredential {
  id: string;
  userId: string;
  credentialId: Buffer;
  publicKey: Buffer;
  signCount: number;
  createdAt: Date;
}

export interface Session {
  tokenHash: Buffer;
  userId: string;
  createdAt: Date;
  lastUsedAt: Date;
}

export interface Invite {
  tokenHash: Buffer;
  createdBy: string;
  note?: string;
  expiresAt: Date;
  consumedAt?: Date;
  consumedByUserId?: string;
  createdAt: Date;
}

export interface UserContext {
  userId: string;
  displayName: string;
}
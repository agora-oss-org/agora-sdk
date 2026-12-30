// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — a ninth reaction type, "hug", which the Agora
// server accepts (divergence #15).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { User } from "./User";

// 8 reaction types with specific reputation impacts, plus Agora's "hug"
export type ReactionType =
  | "upvote"    // +1 reputation
  | "downvote"  // -1 reputation
  | "like"      // +1 reputation
  | "love"      // +2 reputation
  | "wow"       // +1 reputation
  | "sad"       // 0 reputation
  | "angry"     // 0 reputation
  | "funny"     // +1 reputation
  | "hug";      // +2 reputation (Agora only)

// Reaction counts object stored as JSONB on Entity/Comment
export interface ReactionCounts {
  upvote: number;
  downvote: number;
  like: number;
  love: number;
  wow: number;
  sad: number;
  angry: number;
  funny: number;
  // Agora only. Optional because an Agora server older than the hug reaction does not send
  // the key: read it as `counts.hug ?? 0`.
  hug?: number;
}

// Individual Reaction record from the Reactions table
export interface Reaction {
  id: string;
  projectId: string;
  targetType: "entity" | "comment";
  targetId: string;
  userId: string;
  reactionType: ReactionType;
  createdAt: string;
  updatedAt: string;
  user?: User;
}

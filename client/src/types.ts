export interface User {
  id: string;
  username: string;
  name: string;
  bio: string;
  website: string;
  avatar: string;
  isPrivate: boolean;
  role?: "user" | "admin";
  isVerified?: boolean;
}

export interface Post {
  _id: string;
  author: User;
  caption: string;
  image: string;
  hashtags: string[];
  likesCount: number;
  commentsCount: number;
  likedByMe: boolean;
  createdAt: string;
}

export interface Comment {
  _id: string;
  author: User;
  text: string;
  createdAt: string;
}

export interface Story {
  _id: string;
  author: User;
  mediaUrl: string;
  mediaType: "image" | "video";
  caption: string;
  createdAt: string;
  expiresAt: string;
  viewed?: boolean;
}

export interface Reel {
  _id: string;
  author: User;
  videoUrl: string;
  caption: string;
  hashtags: string[];
  likesCount: number;
  viewsCount: number;
  createdAt: string;
}

export interface Message {
  _id: string;
  sender: User;
  text: string;
  mediaUrl: string;
  readAt: string | null;
  createdAt: string;
}

export interface Conversation {
  _id: string;
  peer: User;
  lastMessage: Message | null;
  lastMessageAt: string;
  unreadCount: number;
}

export interface PixoraNotification {
  _id: string;
  actor: User;
  kind: string;
  message: string;
  targetId?: string;
  readAt: string | null;
  createdAt: string;
}

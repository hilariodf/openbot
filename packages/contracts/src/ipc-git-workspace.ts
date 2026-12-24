import { isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const GIT_FILE_ACTIONS = ["stage", "unstage", "discard"] as const;
export type GitFileAction = (typeof GIT_FILE_ACTIONS)[number];

export const GIT_FILE_STATUSES = ["modified", "added", "deleted", "renamed", "untracked"] as const;
export type GitFileStatus = (typeof GIT_FILE_STATUSES)[number];

export const GIT_WORKSPACE_LIMITS = {
  maxPathLength: 1024,
  maxBranchLength: 200,
  maxTitleLength: 240,
  maxBodyLength: 16_000,
  maxFiles: 500,
  maxDiffLength: 256_000,
} as const;

export interface GitWorktreeInfo {
  readonly worktreePath: string;
  readonly branchName: string;
  readonly baseCommit: string;
  readonly sourceDirty: boolean;
}

export interface GitDiffFile {
  readonly path: string;
  readonly status: GitFileStatus;
  readonly staged: boolean;
  readonly unstaged: boolean;
  readonly diff: string;
}

export interface GitDiffSnapshot {
  readonly worktreePath: string;
  readonly branchName: string;
  readonly baseCommit: string;
  readonly files: readonly GitDiffFile[];
}

export interface CreateThreadWorktreeInput {
  readonly repoPath: string;
  readonly threadId: string;
  readonly branchName?: string;
  readonly baseRef?: string;
}

export interface RemoveThreadWorktreeInput {
  readonly worktreePath: string;
  readonly force?: boolean;
}

export interface ReadWorktreeDiffInput {
  readonly worktreePath: string;
}

export interface ApplyGitFileActionInput {
  readonly worktreePath: string;
  readonly path: string;
  readonly action: GitFileAction;
}

export interface CreatePullRequestInput {
  readonly worktreePath: string;
  readonly title: string;
  readonly body: string;
  readonly base?: string;
}

export interface CreatePullRequestResult {
  readonly branchName: string;
  readonly url: string;
  readonly branchReady: boolean;
  readonly message: string;
}

function parseBoundedText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.trim().length === 0 || value.length > max) {
    throw new Error(`Invalid ${label}.`);
  }
  return value.trim();
}

function parseOptionalBoundedText(value: unknown, max: number, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isString(value)) throw new Error(`Invalid ${label}.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > max) throw new Error(`Invalid ${label}.`);
  return trimmed;
}

function parseRawBoundedText(value: unknown, max: number, label: string): string {
  if (!isString(value) || value.length > max) throw new Error(`Invalid ${label}.`);
  return value;
}

export function isGitFileAction(value: unknown): value is GitFileAction {
  return isOneOf(GIT_FILE_ACTIONS, value);
}

export function isGitFileStatus(value: unknown): value is GitFileStatus {
  return isOneOf(GIT_FILE_STATUSES, value);
}

export function parseCreateThreadWorktreeInput(value: unknown): CreateThreadWorktreeInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid create worktree input.");
  const branchName = parseOptionalBoundedText(value.branchName, GIT_WORKSPACE_LIMITS.maxBranchLength, "branchName");
  const baseRef = parseOptionalBoundedText(value.baseRef, GIT_WORKSPACE_LIMITS.maxBranchLength, "baseRef");
  return {
    repoPath: parseBoundedText(value.repoPath, GIT_WORKSPACE_LIMITS.maxPathLength, "repoPath"),
    threadId: parseBoundedText(value.threadId, 128, "threadId"),
    ...(branchName === undefined ? {} : { branchName }),
    ...(baseRef === undefined ? {} : { baseRef }),
  };
}

export function parseRemoveThreadWorktreeInput(value: unknown): RemoveThreadWorktreeInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid remove worktree input.");
  if (value.force !== undefined && !isBoolean(value.force)) throw new Error("Invalid force flag.");
  return {
    worktreePath: parseBoundedText(value.worktreePath, GIT_WORKSPACE_LIMITS.maxPathLength, "worktreePath"),
    ...(value.force === undefined ? {} : { force: value.force }),
  };
}

export function parseReadWorktreeDiffInput(value: unknown): ReadWorktreeDiffInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid read diff input.");
  return {
    worktreePath: parseBoundedText(value.worktreePath, GIT_WORKSPACE_LIMITS.maxPathLength, "worktreePath"),
  };
}

export function parseApplyGitFileActionInput(value: unknown): ApplyGitFileActionInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid git file action input.");
  if (!isGitFileAction(value.action)) throw new Error("Invalid git file action.");
  return {
    worktreePath: parseBoundedText(value.worktreePath, GIT_WORKSPACE_LIMITS.maxPathLength, "worktreePath"),
    path: parseBoundedText(value.path, GIT_WORKSPACE_LIMITS.maxPathLength, "path"),
    action: value.action,
  };
}

export function parseCreatePullRequestInput(value: unknown): CreatePullRequestInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid create PR input.");
  const base = parseOptionalBoundedText(value.base, GIT_WORKSPACE_LIMITS.maxBranchLength, "base");
  return {
    worktreePath: parseBoundedText(value.worktreePath, GIT_WORKSPACE_LIMITS.maxPathLength, "worktreePath"),
    title: parseBoundedText(value.title, GIT_WORKSPACE_LIMITS.maxTitleLength, "title"),
    body: parseRawBoundedText(value.body, GIT_WORKSPACE_LIMITS.maxBodyLength, "body"),
    ...(base === undefined ? {} : { base }),
  };
}

export function decodeGitWorktreeInfo(value: unknown): GitWorktreeInfo {
  if (!isDynamicRecord(value) || !isBoolean(value.sourceDirty)) throw new Error("Invalid worktree info.");
  return {
    worktreePath: parseBoundedText(value.worktreePath, GIT_WORKSPACE_LIMITS.maxPathLength, "worktreePath"),
    branchName: parseBoundedText(value.branchName, GIT_WORKSPACE_LIMITS.maxBranchLength, "branchName"),
    baseCommit: parseBoundedText(value.baseCommit, 128, "baseCommit"),
    sourceDirty: value.sourceDirty,
  };
}

export function decodeGitDiffFile(value: unknown): GitDiffFile {
  if (
    !isDynamicRecord(value) ||
    !isGitFileStatus(value.status) ||
    !isBoolean(value.staged) ||
    !isBoolean(value.unstaged)
  ) {
    throw new Error("Invalid git diff file.");
  }
  return {
    path: parseBoundedText(value.path, GIT_WORKSPACE_LIMITS.maxPathLength, "path"),
    status: value.status,
    staged: value.staged,
    unstaged: value.unstaged,
    diff: parseRawBoundedText(value.diff, GIT_WORKSPACE_LIMITS.maxDiffLength, "diff"),
  };
}

export function decodeGitDiffSnapshot(value: unknown): GitDiffSnapshot {
  if (!isDynamicRecord(value) || !Array.isArray(value.files)) throw new Error("Invalid git diff snapshot.");
  return {
    worktreePath: parseBoundedText(value.worktreePath, GIT_WORKSPACE_LIMITS.maxPathLength, "worktreePath"),
    branchName: parseBoundedText(value.branchName, GIT_WORKSPACE_LIMITS.maxBranchLength, "branchName"),
    baseCommit: parseBoundedText(value.baseCommit, 128, "baseCommit"),
    files: value.files.map(decodeGitDiffFile),
  };
}

export function decodeCreatePullRequestResult(value: unknown): CreatePullRequestResult {
  if (!isDynamicRecord(value) || !isBoolean(value.branchReady)) throw new Error("Invalid create PR result.");
  return {
    branchName: parseBoundedText(value.branchName, GIT_WORKSPACE_LIMITS.maxBranchLength, "branchName"),
    url: parseRawBoundedText(value.url, GIT_WORKSPACE_LIMITS.maxPathLength, "url"),
    branchReady: value.branchReady,
    message: parseRawBoundedText(value.message, 1_000, "message"),
  };
}

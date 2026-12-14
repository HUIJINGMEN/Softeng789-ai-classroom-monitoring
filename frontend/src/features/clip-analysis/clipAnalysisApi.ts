import { request } from '../../lib/apiClient';

const MAX_BYTES = 8 * 1024 * 1024;

export type ClipAnalysisMode = 'actions' | 'scene';

export interface ActionCandidates {
  provider: 'mmaction2';
  modelVersion: string;
  predictions: { label: string; score: number }[];
}

export interface SceneDescription {
  provider: 'ollama';
  model: string;
  description: {
    summary: string;
    observations: { frames: number[]; detail: string }[];
  };
  requiresReview: true;
}

function path(sessionId: string) {
  return `/api/vision/sessions/${encodeURIComponent(sessionId)}/clip-analysis`;
}

export function validateClip(file: File): string {
  if (!file.size || file.size > MAX_BYTES) return 'Choose a non-empty clip no larger than 8 MB.';
  if (!file.name.toLowerCase().endsWith('.mp4') || (file.type && file.type !== 'video/mp4')) return 'Choose an MP4 video.';
  return '';
}

export function clipAnalysisAvailable(sessionId: string, signal: AbortSignal) {
  return request<{ enabled: boolean }>(path(sessionId), { signal });
}

function analyze<T>(sessionId: string, mode: ClipAnalysisMode, file: File, signal: AbortSignal) {
  return request<T>(`${path(sessionId)}/${mode}`, {
    method: 'POST', body: file, signal,
    headers: { 'Content-Type': 'video/mp4', 'X-Adult-Or-Synthetic-Clip': 'true' },
  });
}

export const classifyClip = (id: string, file: File, signal: AbortSignal) => analyze<ActionCandidates>(id, 'actions', file, signal);
export const describeClip = (id: string, file: File, signal: AbortSignal) => analyze<SceneDescription>(id, 'scene', file, signal);

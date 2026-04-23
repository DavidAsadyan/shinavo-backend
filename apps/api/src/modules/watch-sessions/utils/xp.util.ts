export const XP_PER_EPISODE = 5;
export const XP_PER_TITLE = 50;
export const XP_DAILY_LIMIT = 200;
export const VERIFIED_HOURLY_LIMIT = 6;

// Fixed thresholds for levels 1–5; level N >= 6: start = prev_start + N * 200
const FIXED_THRESHOLDS = [0, 100, 250, 500, 1000, 2000];

export function computeLevel(totalXp: number): {
  level: number;
  currentThreshold: number;
  nextThreshold: number;
} {
  let level = 1;
  let currentThreshold = 0;
  let nextThreshold = FIXED_THRESHOLDS[1]; // 100

  while (totalXp >= nextThreshold) {
    level++;
    currentThreshold = nextThreshold;
    if (level < FIXED_THRESHOLDS.length) {
      nextThreshold = FIXED_THRESHOLDS[level];
    } else {
      nextThreshold = currentThreshold + level * 200;
    }
  }

  return { level, currentThreshold, nextThreshold };
}

export interface SessionSnapshot {
  max_position_sec: number;
  duration_sec: number | null;
  watched_sec_estimate: number;
  ended_normally: boolean;
  tab_active_ratio: number;
  playback_rate: number;
  seek_forward_sec: number;
  started_at: Date;
}

export function computeConfidence(s: SessionSnapshot): number {
  const dur = s.duration_sec;
  if (!dur || dur <= 0) return 0;

  let score = 0;

  // Progress ratio
  const progress = s.max_position_sec / dur;
  if (progress >= 0.95) score += 30;
  else if (progress >= 0.85) score += 25;
  else if (progress >= 0.50) score += 15;
  else if (progress >= 0.30) score += 5;

  // Playback ratio (real watch time)
  const playbackRatio = s.watched_sec_estimate / dur;
  if (playbackRatio >= 0.80) score += 30;
  else if (playbackRatio >= 0.60) score += 20;
  else if (playbackRatio >= 0.40) score += 10;

  // Natural end
  if (s.ended_normally) score += 15;

  // Tab active ratio
  if (s.tab_active_ratio >= 0.80) score += 10;
  else if (s.tab_active_ratio >= 0.50) score += 5;

  // Anti-speed penalty
  if (s.playback_rate > 1.75) score -= 20;
  else if (s.playback_rate > 1.5) score -= 10;

  // Impossibly fast completion
  const elapsedSec = (Date.now() - s.started_at.getTime()) / 1000;
  if (elapsedSec < dur * 0.10) score -= 50;

  // Excessive seek-forward
  if (s.seek_forward_sec > dur * 0.8) score -= 20;

  return Math.max(0, Math.min(100, score));
}

export function confidenceToStatus(score: number): string {
  if (score >= 70) return 'verified';
  if (score >= 30) return 'tracked';
  return 'suspicious';
}

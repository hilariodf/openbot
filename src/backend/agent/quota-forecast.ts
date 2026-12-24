import type { QuotaForecast } from "@openbot/contracts/ipc";

export interface QuotaSample {
  readonly timestampMs: number;
  readonly remainingRatio: number;
}

export interface BackupModelCandidate {
  readonly provider: string;
  readonly model: string;
  readonly providerAccountId?: string;
  readonly reasoningEffort?: string;
}

export interface QuotaForecastOptions {
  readonly thresholdRatio?: number;
}

const DEFAULT_BACKUP_THRESHOLD_RATIO = 0.15;

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function forecastQuotaExhaustion(
  samples: readonly QuotaSample[],
  options?: QuotaForecastOptions,
): QuotaForecast {
  const threshold = clampRatio(options?.thresholdRatio ?? DEFAULT_BACKUP_THRESHOLD_RATIO);
  if (samples.length === 0) {
    return {
      remainingRatio: 1,
      burnRatePerHour: 0,
      estimatedMinutesLeft: null,
      shouldSwitchToBackup: false,
    };
  }

  const ordered = [...samples].sort((a, b) => a.timestampMs - b.timestampMs);
  const first = ordered[0];
  const latest = ordered[ordered.length - 1];
  if (!first || !latest) {
    return {
      remainingRatio: 1,
      burnRatePerHour: 0,
      estimatedMinutesLeft: null,
      shouldSwitchToBackup: false,
    };
  }

  const remainingRatio = clampRatio(latest.remainingRatio);
  const elapsedHours = (latest.timestampMs - first.timestampMs) / 3_600_000;
  const consumed = clampRatio(first.remainingRatio) - remainingRatio;
  const burnRatePerHour = elapsedHours > 0 && consumed > 0 ? consumed / elapsedHours : 0;
  const estimatedMinutesLeft = burnRatePerHour > 0 ? (remainingRatio / burnRatePerHour) * 60 : null;

  return {
    remainingRatio,
    burnRatePerHour,
    estimatedMinutesLeft,
    shouldSwitchToBackup: remainingRatio <= threshold,
  };
}

export function selectProactiveBackupModel(input: {
  readonly forecast: QuotaForecast;
  readonly currentProvider: string;
  readonly currentModel: string;
  readonly backupOrder: readonly BackupModelCandidate[];
}): BackupModelCandidate | null {
  if (!input.forecast.shouldSwitchToBackup) return null;
  return (
    input.backupOrder.find(
      (candidate) => candidate.provider !== input.currentProvider || candidate.model !== input.currentModel,
    ) ?? null
  );
}

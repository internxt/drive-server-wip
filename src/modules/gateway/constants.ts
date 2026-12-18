import { LimitLabels } from '../feature-limit/limits.enum';

export const FileVersioningFeature = 'fileVersioning';

export const FeatureNameLimitMap: Record<string, LimitLabels> = {
  cli: LimitLabels.CliAccess,
  rclone: LimitLabels.RcloneAccess,
  [FileVersioningFeature]: LimitLabels.FileVersionEnabled,
};

export const FileVersioningLimitLabels = [
  LimitLabels.FileVersionEnabled,
  LimitLabels.FileVersionMaxSize,
  LimitLabels.FileVersionRetentionDays,
  LimitLabels.FileVersionMaxNumber,
];

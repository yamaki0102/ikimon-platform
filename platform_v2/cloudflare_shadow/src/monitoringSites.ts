import { prototypeEnabledForViewer, viewerFromSession, type FeatureRolloutEnvironment, type ViewerIdentity } from "./prototype-flags";

export const MONITORING_FLAG = "MONITORING_V1_ENABLED";
export const MONITORING_CONTEXT_KIND = "monitoring";

export type MonitoringShotType = "overview" | "ground" | "canopy" | "detail";
export type MonitoringPoint = {
  readonly id: string;
  readonly seq: number;
  readonly label: string;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly headingDeg: number | null;
  readonly shotTypes: readonly MonitoringShotType[];
  readonly referenceObservationIds: Readonly<Partial<Record<MonitoringShotType, string>>>;
};
export type MonitoringSite = {
  readonly siteId: string;
  readonly label: string;
  readonly allowBaselineFromFirstShot?: boolean;
  readonly points: readonly MonitoringPoint[];
};

export const pointHasPosition = (p: MonitoringPoint): boolean => p.lat !== null && p.lng !== null && Number.isFinite(p.lat) && Number.isFinite(p.lng);
export const siteCanShootPoint = (site: MonitoringSite, p: MonitoringPoint): boolean => pointHasPosition(p) || Boolean(site.allowBaselineFromFirstShot);

export function monitoringFlagAllows(env: FeatureRolloutEnvironment, session: ViewerIdentity | null | undefined, now: Date = new Date()): boolean {
  const v = viewerFromSession(session);
  return prototypeEnabledForViewer(env, MONITORING_FLAG, v.principalId, v.role, now);
}

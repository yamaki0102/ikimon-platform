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

export const MONITORING_SITES: readonly MonitoringSite[] = [
  {
    siteId: "7cb246a5-388b-4acb-b701-2bfd698fac13",
    label: "連理の木の下で",
    points: [
      { id: "p1", seq: 1, label: "連理の木", lat: 34.81435, lng: 137.7327, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
      { id: "p2", seq: 2, label: "小川の橋", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
      { id: "p3", seq: 3, label: "畑の縁", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
      { id: "p4", seq: 4, label: "森の入口", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
    ],
  },
  {
    siteId: "b8e4f912-6a3d-4c7e-9b1f-2a4d8e0c7f51",
    label: "前原の雑木林",
    allowBaselineFromFirstShot: true,
    points: [
      { id: "p1", seq: 1, label: "入口", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
      { id: "p2", seq: 2, label: "林の中央", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
      { id: "p3", seq: 3, label: "林縁", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
      { id: "p4", seq: 4, label: "奥", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
    ],
  },
];

export const MONITORING_PLACE_SITE_IDS: Readonly<Record<string, string>> = { plc_98aaae2aa4bd02fa: "7cb246a5-388b-4acb-b701-2bfd698fac13" };
export const monitoringSiteIdForPlace = (placeId: string): string | null => MONITORING_PLACE_SITE_IDS[placeId] ?? null;
export const monitoringSite = (siteId: string): MonitoringSite | null => MONITORING_SITES.find((s) => s.siteId === siteId) ?? null;
export const pointHasPosition = (p: MonitoringPoint): boolean => p.lat !== null && p.lng !== null && Number.isFinite(p.lat) && Number.isFinite(p.lng);
export const siteCanShootPoint = (site: MonitoringSite, p: MonitoringPoint): boolean => pointHasPosition(p) || Boolean(site.allowBaselineFromFirstShot);

export function monitoringAccess(env: FeatureRolloutEnvironment, session: ViewerIdentity | null | undefined, siteId: string, now: Date = new Date()): MonitoringSite | null {
  const site = monitoringSite(siteId);
  if (!site) return null;
  const v = viewerFromSession(session);
  return prototypeEnabledForViewer(env, MONITORING_FLAG, v.principalId, v.role, now) ? site : null;
}

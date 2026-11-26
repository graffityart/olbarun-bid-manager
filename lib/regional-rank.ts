// Busan-only advertising: an observation is NOT regional proof merely because
// a browser uses Korean locale, timezone, geolocation override or a VPS IP.
// This module deliberately fails closed until an independently verified regional
// observation provider can supply an attested provenance record.
export const REQUIRED_REGION = 'KR-26'; // Busan metropolitan city

type RegionEvidence = { code?: string; verified?: boolean; verificationMethod?: string; providerId?: string | null; evidenceId?: string | null; reason?: string };
type RankObservation = { region?: RegionEvidence; device?: string; keyword?: string; expectedHost?: string; status?: string; rank?: number | null; observedAt?: string; [key: string]: unknown };
type VerificationOptions = { device?: string; keyword?: string; host?: string; now?: number };

export function regionalRankVerified(observation: RankObservation | null | undefined, { device, keyword, host, now = Date.now() }: VerificationOptions = {}) {
  if (!observation || observation.region?.code !== REQUIRED_REGION) return false;
  if (observation.region?.verified !== true) return false;
  if (observation.region?.verificationMethod !== 'independent-provider') return false;
  if (typeof observation.region?.providerId !== 'string' || !observation.region.providerId.trim()) return false;
  if (typeof observation.region?.evidenceId !== 'string' || !observation.region.evidenceId.trim()) return false;
  if ((device !== 'PC' && device !== 'MOBILE') || observation.device !== device) return false;
  if (!keyword || observation.keyword !== keyword || !host || observation.expectedHost !== host) return false;
  if (observation.status !== 'visible' || typeof observation.rank !== 'number' || !Number.isInteger(observation.rank) || observation.rank < 1) return false;
  const observedAt = Date.parse(observation.observedAt ?? '');
  if (!Number.isFinite(observedAt) || observedAt > now + 5000 || now - observedAt > 60000) return false;
  return true;
}

export function unverifiedRegionalObservation(observation: RankObservation,collectorEnvironment='VPS') {
  return {
    ...observation,
    region: {
      code: REQUIRED_REGION,
      verified: false,
      verificationMethod: 'none',
      providerId: null,
      evidenceId: null,
      reason: collectorEnvironment==='WINDOWS_NOTEBOOK'?'Notebook search results do not independently establish Busan geographic targeting':'VPS search results do not establish Busan geographic targeting',
    },
  };
}

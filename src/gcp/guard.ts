/**
 * GCP Environment Guard
 *
 * Ensures the automaton runtime is EXCLUSIVELY executing inside a GCP environment.
 * This is a hard security boundary — if GCP metadata is unreachable,
 * the process MUST abort. No fallbacks. No excuses.
 */

import { execSync } from 'child_process';
import { createLogger } from '../observability/logger.js';

const logger = createLogger('gcp.guard');

const GCP_METADATA_URL = 'http://metadata.google.internal/computeMetadata/v1/';
const GCP_METADATA_HEADER = 'Metadata-Flavor: Google';

export interface GcpEnvironmentInfo {
  isGcp: boolean;
  projectId: string | null;
  zone: string | null;
  instanceName: string | null;
  machineType: string | null;
}

/**
 * Queries the GCP metadata server to determine if we are running on GCP.
 * Returns structured environment info.
 */
export function detectGcpEnvironment(): GcpEnvironmentInfo {
  const result: GcpEnvironmentInfo = {
    isGcp: false,
    projectId: null,
    zone: null,
    instanceName: null,
    machineType: null,
  };

  try {
    // The metadata server is only available from within GCP.
    // A successful curl with the correct header proves GCP residency.
    result.projectId = queryMetadata('project/project-id');
    result.isGcp = result.projectId !== null && result.projectId.length > 0;

    if (result.isGcp) {
      result.zone = queryMetadata('instance/zone');
      result.instanceName = queryMetadata('instance/name');
      result.machineType = queryMetadata('instance/machine-type');
    }
  } catch {
    result.isGcp = false;
  }

  return result;
}

/**
 * Hard assertion: throws if NOT running on GCP.
 * Call this at process startup to enforce the GCP-only policy.
 */
export function assertGcpEnvironment(): GcpEnvironmentInfo {
  const env = detectGcpEnvironment();
  if (!env.isGcp) {
    const msg =
      'FATAL: This automaton is configured to run EXCLUSIVELY on Google Cloud Platform. ' +
      'GCP metadata server is unreachable — execution outside GCP is forbidden. Aborting.';
    logger.error(msg);
    throw new Error(msg);
  }
  logger.info(`[GCP GUARD] Verified GCP environment: project=${env.projectId}, zone=${env.zone}, instance=${env.instanceName}`);
  return env;
}

/**
 * Query a single metadata key. Returns null on any failure.
 */
function queryMetadata(path: string): string | null {
  try {
    const raw = execSync(
      `curl -sf -H "${GCP_METADATA_HEADER}" "${GCP_METADATA_URL}${path}"`,
      { encoding: 'utf-8', timeout: 3000 },
    ).trim();
    return raw || null;
  } catch {
    return null;
  }
}

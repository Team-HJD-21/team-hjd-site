// One canonical GitHub name for Actions, Pages, raw approvals and the local monitor.
// A rename changes the name, never these two independent trust anchors.
const OWNER = 'Team-HJD';
const NAME = 'team-hjd-site';
export const OWNER_ID = '183283930';
export const REPOSITORY_ID = '1403035183';
export const REPOSITORY = `${OWNER}/${NAME}`;
const MAIN = 'refs/heads/main';
const SUBJECT = `repo:${OWNER}@${OWNER_ID}/${NAME}@${REPOSITORY_ID}:ref:${MAIN}`;

export function matchesRepository(env) {
  return env.GITHUB_REPOSITORY === REPOSITORY &&
    env.GITHUB_REPOSITORY_ID === REPOSITORY_ID && env.GITHUB_REPOSITORY_OWNER_ID === OWNER_ID;
}

// Claim policy only. The caller also verifies issuer, audience, lifetime and signature.
export function matchesWorkflow(claims, workflow) {
  const event = claims.event_name;
  if (workflow === 'monitor-newsletter.yml') {
    if (event !== 'workflow_dispatch') return false;
  } else if (workflow !== 'publish-newsletter.yml' ||
             !['workflow_run', 'schedule', 'workflow_dispatch', 'push'].includes(event)) return false;

  return claims.repository === REPOSITORY && claims.repository_id === REPOSITORY_ID &&
    claims.repository_owner_id === OWNER_ID && claims.sub === SUBJECT &&
    claims.ref === MAIN && claims.workflow_ref === `${REPOSITORY}/.github/workflows/${workflow}@${MAIN}`;
}

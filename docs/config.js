// Set this to the HTTPS URL printed by Wrangler after deployment.
export const raceEndpoint = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
  ? `http://${location.hostname}:8787`
  : '';

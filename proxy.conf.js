// Targets come from the shell, then .env.local, then test (see .env.example). Restart to apply.
const { readLocalEnv } = require('./scripts/local-env');

const env = readLocalEnv();

module.exports = {
  // DEMI_API_PATH. DEMI has no dev instance; the edge maps /demi/api onto DEMI's /api, and so does this rule.
  '/demi/api': {
    target: env.DEMI_API_TARGET || 'https://demi-apim-test.azure-api.net',
    secure: false,
    changeOrigin: true,
    pathRewrite: { '^/demi/api': '/api' }
  },
  // View Document's cached public route. The edge serves /demi-search itself, so no pathRewrite.
  '/demi-search': {
    target: env.DEMI_SEARCH_TARGET || 'https://test.projects.eao.gov.bc.ca',
    secure: false,
    changeOrigin: true
  }
};

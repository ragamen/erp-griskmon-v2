const STORAGE_KEY = 'griskmon_fiscal_config_v2';

const DEFAULT_CONFIG = {
  iva_general_percent: 16,
  igtf_enabled: true,
  igtf_percent: 3,
  igtf_methods: ['Divisas']
};

function readStoredConfig() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : DEFAULT_CONFIG;
  } catch {
    return DEFAULT_CONFIG;
  }
}

export const FISCAL_CONFIG = readStoredConfig();

export function persistFiscalConfig(config) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    window.location.reload(); // Reload to refresh configuration globally
  } catch (e) {
    console.error('Error persisting fiscal config:', e.message);
  }
}

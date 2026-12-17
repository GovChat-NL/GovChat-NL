// Which functions are on for the signed-in user, for "Wat is er nieuw" in the tour: the assistant's
// tools, the Office file types and the apps this user sees in the app menu. Everything comes from
// files the admin panel already publishes; nothing is sent. A file that cannot be read counts as
// "off", so the tour never points at something the user does not have.
import { loadAppAccess } from './app-access.js?v=20261216-1';

const TOOLS_URL = '/govchat-overlay/orchestrator-config.json';
const OFFICE_URL = '/govchat-overlay/office-config.json';
const APPS_URL = '/govchat-overlay/apps.json';

async function readJson(fetcher, url) {
  try {
    const response = await fetcher(url, { cache: 'no-store', credentials: 'same-origin' });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

export function featuresFrom({ tools, office, apps, access }) {
  const toolSwitches = isObject(tools?.tools)
    ? Object.fromEntries(Object.entries(tools.tools).filter(([, on]) => on === true))
    : {};
  const officeSwitches = isObject(office) && office.schemaVersion === 1
    ? Object.fromEntries(Object.entries(office).filter(([, value]) => isObject(value) && value.enabled === true).map(([type]) => [type, true]))
    : {};
  const listed = isObject(apps) && apps.enabled !== false && Array.isArray(apps.apps) ? apps.apps : [];
  const visible = access && typeof access.filter === 'function' ? access.filter(listed) : [];
  return {
    tools: toolSwitches,
    office: officeSwitches,
    apps: visible.map(app => app?.id).filter(id => typeof id === 'string'),
  };
}

export async function loadTourFeatures({ fetcher = (...args) => fetch(...args), access = loadAppAccess } = {}) {
  const [tools, office, apps, appAccess] = await Promise.all([
    readJson(fetcher, TOOLS_URL), readJson(fetcher, OFFICE_URL), readJson(fetcher, APPS_URL),
    Promise.resolve().then(() => access()).catch(() => null),
  ]);
  return featuresFrom({ tools, office, apps, access: appAccess });
}

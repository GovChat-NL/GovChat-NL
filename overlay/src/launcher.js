import { chatHeader, headerActionHost, styleHeaderAction } from './shared/header-actions.js?v=20261209-header-controls';

// Header placement is repaired after React replaces navigation on route changes.
// Keep a body fallback for the brief interval while the chat header mounts.
export function placeButton(button) {
  if (!button) return;
  const header = chatHeader();
  const explicitMount = window.location.pathname === '/versimpelaar/' ? document.querySelector('[data-govchat-launcher-mount="versimpelaar"]') : null;
  const host = explicitMount || headerActionHost() || document.body;
  if (button.parentElement !== host) host.append(button);
  styleHeaderAction(button, header);
  button.classList.toggle('gc-launcher-fallback', !explicitMount && !header);
}
window.GovChatLauncher = { placeButton };

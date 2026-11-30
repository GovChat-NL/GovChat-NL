// Header placement is repaired after React replaces navigation on route changes.
// Keep a body fallback for the brief interval while the chat header mounts.
export function placeButton(button) {
  if (!button) return;
  const input = document.querySelector('textarea[data-testid="text-input"]');
  const main = input?.closest('main');
  const toggle = document.querySelector('[data-testid="header-open-sidebar-button"]');
  const header = toggle?.parentElement?.parentElement || main?.querySelector('header') || document.querySelector('[data-testid="chat-header"]');
  const explicitMount = window.location.pathname === '/versimpelaar/' ? document.querySelector('[data-govchat-launcher-mount="versimpelaar"]') : null;
  const host = explicitMount || header || document.body;
  if (button.parentElement !== host) host.append(button);
  button.classList.toggle('gc-launcher-fallback', !explicitMount && !header);
}
window.GovChatLauncher = { placeButton };

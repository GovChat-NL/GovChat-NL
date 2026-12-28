// The overview uses the page URL. A workspace adds its current substep,
// and gains a case ID as soon as the first chat request creates the case.
export function setupCaseNavigation(store, { loadCase, displayCase, showError, onOpen }, browser = window) {
  function workspaceParams() {
    const params = new URLSearchParams();
    if (store.state.view === "workspace") {
      if (store.state.conversationId) params.set("case", store.state.conversationId);
      params.set("step", store.activeSubstep().id);
    }
    return params;
  }

  let previous = workspaceParams();
  let applying = false;
  let navigation = 0;

  function writeUrl(replace) {
    const params = workspaceParams();
    previous = params;
    const url = new URL(browser.location.href);
    url.searchParams.delete("case");
    url.searchParams.delete("step");
    for (const [key, value] of params) url.searchParams.append(key, value);
    if (url.href !== browser.location.href) {
      if (replace) browser.history.replaceState(browser.history.state, "", url);
      else browser.history.pushState(null, "", url);
    }
  }

  function storeNavigated() {
    if (applying || previous.toString() === workspaceParams().toString()) return;
    navigation++;
    // When a draft gets its ID, update its existing history entry.
    const savedDraft = previous.has("step") && !previous.has("case") && Boolean(store.state.conversationId) && store.state.view === "workspace";
    writeUrl(savedDraft);
  }
  store.subscribe("screen", storeNavigated);
  store.subscribe("conversation", storeNavigated);

  // Loading a case changes the conversation, substep and view together.
  // Commit one browser history entry after all three are in place.
  function commit(update, replace) {
    applying = true;
    try {
      update();
    } finally {
      applying = false;
    }
    writeUrl(replace);
  }

  async function navigate(caseId, stepId, view, { initial = false, replace = false } = {}) {
    const request = ++navigation;
    let data;
    if (caseId && (initial || caseId !== store.state.conversationId || (view === "workspace" && store.state.view === "overview"))) {
      try {
        data = await loadCase(caseId);
      } catch (err) {
        if (request === navigation) throw err;
        return;
      }
    }
    if (request !== navigation) return;

    commit(() => {
      if (data) {
        displayCase(caseId, stepId, data);
      } else if (view === "workspace") {
        if (!caseId && store.state.conversationId) store.startNewSession();
        const index = store.substeps.findIndex((s) => s.id === stepId);
        if (index >= 0) store.setActiveSubstep(index);
      }
      if (view !== store.state.view) store.setView(view);
    }, replace);
    if (view !== "workspace" || !caseId) onOpen?.(null);
    else if (data) onOpen?.(data.caseState);
  }

  async function restore(initial = false) {
    const params = new URL(browser.location.href).searchParams;
    const caseId = params.get("case");
    const stepId = params.get("step");
    const linked = Boolean(caseId || stepId);
    // Keep the existing session resume behavior for visits to the bare URL.
    const view = linked ? "workspace" : initial ? store.state.view : "overview";
    try {
      await navigate(linked ? caseId : store.state.conversationId, stepId, view, { initial, replace: true });
    } catch (err) {
      commit(() => {
        store.startNewSession();
        store.setView("workspace");
      }, true);
      onOpen?.(null);
      showError(`Kon casus niet laden: ${String(err?.message || err).replace(/\.+$/, "")}. Start een nieuwe casus of selecteer een bestaande casus uit het casusoverzicht.`);
    }
  }

  browser.addEventListener("popstate", () => restore());
  return {
    restoreInitial: () => restore(true),
    openCase: (caseId, stepId) => navigate(caseId, stepId, "workspace"),
  };
}

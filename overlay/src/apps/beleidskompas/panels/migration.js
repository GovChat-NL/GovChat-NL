import { downloadMigration, migrationRequest, runningRequest } from "../beleidskompas-api.js";

export function setupMigration(dialog, openDestination) {
  const download = dialog.querySelector("[data-export]");
  const start = dialog.querySelector("[data-start]");
  const upload = dialog.querySelector("[data-import]");
  const input = dialog.querySelector("input");
  const status = dialog.querySelector('[role="status"]');
  const later = dialog.querySelectorAll("[data-later]");
  for (const button of later) button.onclick = () => dialog.close();
  let opening = 0;

  return function migration(state) {
    if (dialog.open) dialog.close();
    const ticket = ++opening;
    if (!state?.live_version_id || state.template_version_id === state.live_version_id) return;
    const current = () => opening === ticket && dialog.open;
    const source = state.id;
    let digest;
    let destination;
    let busy = false;

    function render() {
      const next = destination ? upload : digest ? start : download;
      for (const button of [download, start, upload]) {
        if (button === next) button.setAttribute("aria-current", "step");
        else button.removeAttribute("aria-current");
      }
      download.disabled = busy;
      start.disabled = busy || !digest || Boolean(destination);
      upload.disabled = busy || !destination;
      for (const button of later) button.disabled = busy;
    }

    async function run(action) {
      if (busy) return;
      busy = true;
      render();
      try {
        await action();
      } catch (error) {
        if (current()) status.textContent = error.message;
      } finally {
        busy = false;
        if (current()) render();
      }
    }

    download.onclick = () => run(async () => {
      status.textContent = "Casus wordt geëxporteerd…";
      digest = null;
      destination = null;
      if (await runningRequest(source)) throw new Error("Wacht tot het huidige antwoord klaar is en exporteer de casus opnieuw.");
      digest = await downloadMigration(source);
      if (!current()) return;
      status.textContent = "Bestand gedownload. Start nu de nieuwe casus.";
    });
    start.onclick = () => run(async () => {
      status.textContent = "Nieuwe casus wordt gestart…";
      destination = await migrationRequest(source, null, { digest });
      if (current()) status.textContent = "Selecteer het gedownloade migratiebestand.";
    });
    upload.onclick = () => input.click();
    input.onchange = () => run(async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error("Kies een geldig JSON-migratiebestand.");
      }
      if (!current()) return;
      if (data?.digest !== digest || data.snapshot?.source_id !== source) throw new Error("Kies het bestand dat je voor deze casus hebt gedownload.");
      status.textContent = "Gesprek en casustekst worden hersteld…";
      try {
        const id = await migrationRequest(source, destination, { snapshot: data.snapshot });
        if (!current()) return;
        dialog.close();
        openDestination(id);
      } catch (error) {
        if (error.status === 409) destination = null;
        throw error;
      }
    });
    dialog.oncancel = (event) => { if (busy) event.preventDefault(); };

    status.textContent = "";
    const previous = state.template_version_id
      ? `Deze casus is gemaakt met ${state.template_version_label || "een eerdere templateversie"}.`
      : "De templateversie van deze casus is onbekend.";
    dialog.querySelector("[data-version]").textContent = `${previous} Je kunt verder werken met ${state.live_version_label || "het live template"}.`;
    render();
    dialog.showModal();
  };
}

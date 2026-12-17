// Koppelt in het beheerpaneel elk zichtbaar label aan zijn invoerveld, zodat een
// schermlezer bij het veld de naam voorleest en een klik op het label het veld
// selecteert (WCAG 1.3.1 en 4.1.2). Veel editors bouwen hun formulieren in
// JavaScript op als <label>Naam</label><input>, zonder for en id. Dit script
// vult die koppeling aan, ook voor velden die later worden toegevoegd.
// Een label met een eigen for of met het veld erin blijft ongemoeid.
(function () {
  "use strict";
  var CONTROL = "input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]), select, textarea";
  var counter = 0;

  function controlAfter(label) {
    var next = label.nextElementSibling;
    // Sla een hulptekst of icoon tussen label en veld over, maar zoek niet verder dan twee stappen.
    for (var step = 0; next && step < 3; step += 1, next = next.nextElementSibling) {
      if (next.matches(CONTROL)) return next;
      if (next.tagName === "LABEL") return null;
      var inside = next.querySelectorAll(CONTROL);
      if (inside.length === 1) return inside[0];
      if (inside.length > 1) return null;
    }
    return null;
  }

  function link(root) {
    var labels = (root.querySelectorAll ? root : document).querySelectorAll("label:not([for])");
    for (var i = 0; i < labels.length; i += 1) {
      var label = labels[i];
      if (label.querySelector(CONTROL) || label.getAttribute("aria-hidden") === "true") continue;
      var control = controlAfter(label);
      if (!control || control.labels && control.labels.length) continue;
      if (control.hasAttribute("aria-label") || control.hasAttribute("aria-labelledby")) continue;
      if (!control.id) {
        counter += 1;
        control.id = "gc-veld-" + counter;
      }
      label.htmlFor = control.id;
    }
  }

  var pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    (window.queueMicrotask || setTimeout)(function () { pending = false; link(document); });
  }

  function start() {
    link(document);
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

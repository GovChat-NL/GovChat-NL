// The tools of the assistant, for the block "Wat de assistent kan" on the
// start page. Only the tools that are on for this installation are shown:
// the switches come from orchestrator-config.json and office-config.json,
// read by the same module as "Wat is er nieuw" in the tour.

// Per tool: what switches it on, a short title and text, and an example
// question that a click puts in the question field. Nothing is sent.
export const ASSISTANT_TOOLS = [
  { id: "wetten", requires: { tool: "wetten" }, icon: "wetten",
    title: "Wetten en regelingen", text: "Zoekt de geldende tekst op wetten.overheid.nl, met een link. Geen juridisch advies.",
    prompt: "Wat zegt artikel 5.1 van de Woo?" },
  { id: "lokale_regelgeving", requires: { tool: "lokale_regelgeving" }, icon: "wetten",
    title: "Lokale regelgeving", text: "Zoekt verordeningen en beleidsregels van gemeenten, provincies en waterschappen op, met een link.",
    prompt: "Wat zegt onze subsidieverordening over voorschotten?" },
  { id: "word", requires: { office: "word" }, icon: "document",
    title: "Word-documenten", text: "Maakt een memo, brief of notitie als Word-bestand, ook met een watermerk.",
    prompt: "Maak een korte memo in Word over het nieuwe beleid voor thuiswerken, met het watermerk Concept." },
  { id: "powerpoint", requires: { office: "powerpoint" }, icon: "slides",
    title: "Presentaties", text: "Maakt een PowerPoint-presentatie van een tekst of een opzet.",
    prompt: "Maak een presentatie van vijf dia's over de aanpak van zwerfafval in de wijk." },
  { id: "excel", requires: { office: "excel" }, icon: "table",
    title: "Excel-bestanden", text: "Zet gegevens in een Excel-werkblad dat je kunt downloaden.",
    prompt: "Zet deze planning in een Excel-bestand: kick-off 12 januari, inspraak 2 februari, besluit 16 maart." },
  { id: "chart", requires: { tool: "chart" }, icon: "chart",
    title: "Grafieken", text: "Tekent een staaf-, lijn- of cirkeldiagram van je cijfers.",
    prompt: "Maak een staafdiagram van het aantal meldingen per maand: januari 120, februari 95, maart 140 en april 110." },
  { id: "diagram", requires: { tool: "diagram" }, icon: "diagram",
    title: "Procesdiagrammen", text: "Zet een werkproces of een afweging in een schema.",
    prompt: "Maak een procesdiagram van de behandeling van een Woo-verzoek, van ontvangst tot besluit." },
  { id: "nos_news", requires: { tool: "nos_news" }, icon: "news",
    title: "Landelijk nieuws", text: "Zoekt het laatste nieuws van de NOS.",
    prompt: "Wat is vandaag het belangrijkste landelijke nieuws?" },
  { id: "l1_news", requires: { tool: "l1_news" }, icon: "news",
    title: "Nieuws uit Limburg", text: "Zoekt het laatste regionale nieuws van L1.",
    prompt: "Wat is er vandaag in het nieuws in Limburg?" },
  { id: "time", requires: { tool: "time" }, icon: "calendar",
    title: "Datums en termijnen", text: "Rekent met datums, weekdagen en termijnen.",
    prompt: "Op welke datum eindigt een termijn van zes weken die vandaag begint?" },
  { id: "holidays", requires: { tool: "holidays" }, icon: "calendar",
    title: "Feestdagen", text: "Weet welke dagen officiële feestdagen zijn.",
    prompt: "Welke officiële feestdagen vallen er in 2027?" },
  { id: "calculator", requires: { tool: "calculator" }, icon: "calculator",
    title: "Rekenen", text: "Rekent bedragen en percentages precies uit.",
    prompt: "Wat is 21% btw over € 1.250?" },
];

const TOOL_ICONS = {
  wetten: '<path d="M12 4v16M7 20h10"/><path d="M5 7h14"/><path d="m5 7-2.5 6a2.5 2.5 0 0 0 5 0zM19 7l-2.5 6a2.5 2.5 0 0 0 5 0z"/>',
  document: '<path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5z"/><path d="M14 3.5v5h5M8.5 13h7M8.5 16.5h5"/>',
  slides: '<rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M12 16.5v3.5M8.5 20h7M8 12.5l3-3 2 2 3-3"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15"/>',
  chart: '<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="6" rx="0.8"/><rect x="10.5" y="7" width="3" height="10" rx="0.8"/><rect x="15.5" y="13" width="3" height="4" rx="0.8"/>',
  diagram: '<rect x="3.5" y="4" width="6" height="5" rx="1.2"/><rect x="14.5" y="4" width="6" height="5" rx="1.2"/><rect x="9" y="15" width="6" height="5" rx="1.2"/><path d="M6.5 9v2.5h11V9M12 11.5V15"/>',
  news: '<path d="M5 5.5h11a1.5 1.5 0 0 1 1.5 1.5v11.5H6.5A2.5 2.5 0 0 1 4 16V6.5a1 1 0 0 1 1-1z"/><path d="M17.5 9.5H20v7.5a1.5 1.5 0 0 1-3 0M7.5 9h6.5M7.5 12.5h6.5M7.5 16h4"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/>',
  calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01M8.5 15h.01M12 15h.01M15.5 15v2.5M8.5 18h.01M12 18h.01"/>',
};

export function toolIconHTML(tool) {
  const lines = Object.hasOwn(TOOL_ICONS, tool?.icon) ? TOOL_ICONS[tool.icon] : TOOL_ICONS.document;
  return `<span class="gc-landing-tool-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${lines}</svg></span>`;
}

// The tools that are on, in the order above. Without the switches (a file
// that cannot be read) nothing is shown, so the page never offers a tool the
// user does not have.
export function availableTools(features) {
  return ASSISTANT_TOOLS.filter((tool) => {
    const need = tool.requires || {};
    if (need.tool) return features?.tools?.[need.tool] === true;
    if (need.office) return features?.office?.[need.office] === true;
    return false;
  });
}

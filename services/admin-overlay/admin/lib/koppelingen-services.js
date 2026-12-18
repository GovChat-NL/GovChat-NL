"use strict";

// De diensten achter de externe koppelingen, één per bron. Elke dienst leest zijn sleutel en bronadres
// eenmalig uit de omgeving en houdt zijn eigen cache en verbindingsstatus bij.
const { createRechtspraakService } = require("./utility-rechtspraak");
const { createKvkService } = require("./utility-kvk");
const { createRuimtelijkePlannenService } = require("./utility-ruimtelijke-plannen");
const { createKnmiService } = require("./utility-knmi");
const { createErfgoedService } = require("./utility-erfgoed");
const { createTedService } = require("./utility-ted");

const FACTORIES = Object.freeze({
  rechtspraak: createRechtspraakService,
  kvk: createKvkService,
  ruimtelijke_plannen: createRuimtelijkePlannenService,
  knmi: createKnmiService,
  erfgoed: createErfgoedService,
  ted: createTedService,
});

function createKoppelingServices(options = {}) {
  return Object.fromEntries(Object.entries(FACTORIES).map(([name, create]) => [name, create(options)]));
}

module.exports = { createKoppelingServices, KOPPELING_TOOLS: Object.freeze(Object.keys(FACTORIES)) };

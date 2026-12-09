'use strict';

const rad = (deg) => (deg * Math.PI) / 180;

/** The crosswind component (kt) for a runway heading and a wind direction and speed. */
function crosswind(runwayHeading, windDirection, windSpeed) {
  const angle = rad(windDirection - runwayHeading);
  return Math.round(Math.abs(Math.sin(angle) * windSpeed));
}

module.exports = { crosswind };

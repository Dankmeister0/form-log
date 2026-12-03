// Unless noted, MET values come from the 2024 Adult Compendium of Physical Activities.
// https://pacompendium.com/adult-compendium/
// Bands use the lower edge of each listed workload, extending to the next band.
const CARDIO_PROFILES = {
  running: {
    measure: 'speed', defaultMet: 7.5,
    bands: [[0, 3.3], [4, 6.5], [4.3, 7.8], [5, 8.5], [5.5, 9], [6, 9.3], [6.7, 10.5], [7, 11], [7.5, 11.8], [8, 12], [8.6, 12.5], [9, 13], [9.3, 14.8], [11, 16.8], [12, 18.5], [13, 19.8], [14, 23]],
  },
  walking: {
    measure: 'speed', defaultMet: 3.5,
    bands: [[0, 2.3], [2, 2.8], [2.5, 3], [2.8, 3.8], [3.5, 4.8], [4, 5.5], [4.5, 7], [5, 8.5]],
  },
  cycling: {
    measure: 'speed', defaultMet: 7,
    bands: [[0, 4], [10, 6.8], [12, 8], [14, 10], [16, 12], [20, 16.8]],
  },
  'stationary-cycling': {
    measure: 'power', defaultMet: 6.8,
    bands: [[0, 3.5], [50, 4], [60, 5], [70, 5.8], [90, 6], [101, 6.8], [126, 8], [151, 10.3], [200, 10.8], [230, 12.5], [270, 13.8], [326, 16.3]],
  },
  swimming: {
    measure: 'pace', defaultMet: 8,
    options: { slow: { label: 'Slow laps', met: 5.8 }, steady: { label: 'Steady laps', met: 8 }, fast: { label: 'Fast laps', met: 9.8 } },
  },
  'stair-climber': { defaultMet: 9.3 },
  rowing: {
    measure: 'power', defaultMet: 7.3,
    bands: [[0, 5], [100, 7.5], [150, 11], [200, 14]],
  },
  elliptical: {
    measure: 'effort', defaultMet: 5,
    options: { moderate: { label: 'Moderate', met: 5 }, vigorous: { label: 'Vigorous', met: 9 } },
  },
  'jump-rope': {
    measure: 'cadence', defaultMet: 11,
    bands: [[0, 8.3], [100, 11.8], [120, 12.3]],
  },
  'pump-it-up': {
    // Modern chart bands approximate exertion using the range reported for older game modes.
    // https://www.kci.go.kr/kciportal/landing/article.kci?arti_id=ART001043313
    measure: 'difficulty', bands: [[1, 4.5], [5, 6], [10, 7.5], [15, 9], [20, 11]],
    // Bar support is modeled as 10% less effort above rest, a game-specific assumption.
    barEffortFactor: 0.9,
  },
};

const KILOMETERS_PER_MILE = 1.609344;
const runMetricLabels = { minutes: 'Duration', workload: 'Average speed', distance: 'Distance' };

function calculateRunMetric(metric, { minutes, workload, distance }) {
  let value;
  if (metric === 'minutes') value = distance / workload * 60;
  else if (metric === 'workload') value = distance / (minutes / 60);
  else if (minutes > 0 && workload > 0) value = workload * (minutes / 60);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function cardioMet(exercise, workload, unit) {
  if (!Object.hasOwn(CARDIO_PROFILES, exercise)) return null;
  const profile = CARDIO_PROFILES[exercise];
  if (workload == null || workload === '') return profile.defaultMet ?? null;
  if (profile.options) return Object.hasOwn(profile.options, workload) ? profile.options[workload].met : null;
  const value = Number(workload);
  if (!profile.bands || !Number.isFinite(value) || value <= 0) return null;
  if (profile.measure === 'difficulty' && !Number.isInteger(value)) return null;
  const rate = profile.measure === 'speed' && unit === 'kg' ? value / KILOMETERS_PER_MILE : value;
  return profile.bands.findLast(([minimum]) => rate + 1e-9 >= minimum)?.[1] ?? null;
}

// Speeds are mph with pounds or km/h with kilograms. Other workloads use the profile's native units.
function estimateCardioCalories(exercise, { minutes, bodyWeight, workload, barHeld }, unit) {
  const duration = Number(minutes);
  const weight = Number(bodyWeight);
  const met = cardioMet(exercise, workload, unit);
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(weight) || weight <= 0 || met === null) return null;
  const effortFactor = barHeld ? CARDIO_PROFILES[exercise].barEffortFactor ?? 1 : 1;
  const adjustedMet = 1 + (met - 1) * effortFactor;
  const kilograms = unit === 'lb' ? weight * 0.45359237 : weight;
  const calories = adjustedMet * 3.5 * kilograms * duration / 200;
  return Number.isFinite(calories) ? calories : null;
}

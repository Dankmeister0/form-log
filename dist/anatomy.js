const INTENSITY_COLORS = ['#dce3dc', '#deebc7', '#c2db9e', '#a0c76e', '#77a64e', '#47763b'];

const HEAD = 'M56 4C46 4 41 10 41 22l1 5c-4-2-4 8 1 10l3 5c2 4 6 6 10 6s8-2 10-6l3-5c5-2 5-12 1-10l1-5C71 10 66 4 56 4Z';
const BODY_HALF = 'M56 42h-8l-2 8-9 5-12 3c-8 2-12 8-14 17L8 99l-3 13-3 29 1 14-2 13 3 5 4-1 1-11 3 4 3-2-1-13 5-17 6-19 4-16 7-8 2 14 1 11-5 16-2 14 1 20 3 21 1 10-2 16-2 29-3 8-7 5c-3 2-3 5 1 6l15 1c4 0 5-3 5-6l1-12 4-26 3-15 1-15 3-21Z';

const FRONT = [
  ['traps', 'M46 48l-9 6-10 3 10 3 13-5Z'],
  ['frontDelts', 'M35 60c-7-3-13-1-17 4-3 4-4 9-5 14 4-2 9-2 13-6Z'],
  ['sideDelts', 'M18 64c-5 3-7 9-8 17l3 5 6-9-2-4Z'],
  ['chest', 'M55 58c-6-3-12-1-18 1l-8 10c2 6 6 10 11 11 6 2 11 0 15-3Z'],
  ['biceps', 'M28 77c4 7 1 13-3 20l-5 10c-3 2-5 0-6-4 2-11 5-19 14-26Z'],
  ['forearms', 'M14 107c2 5 5 6 8 2-2 11-7 25-10 39l-6 2c-2-13 0-29 8-43Z'],
  ['abs', 'M54 80c-4 2-10 2-13 2l2 10c3 1 7 1 11 0Z'],
  ['abs', 'M54 94c-4 1-8 0-11 0l1 10c3 2 7 3 10 1Z'],
  ['abs', 'M54 107c-4 0-7 0-10-2l1 9 9 5Z'],
  ['abs', 'M54 121l-10-6-1 9 11 15Z'],
  ['obliques', 'M38 81l3 4 1 18 1 13-2 11-6 5 5-16-1-14-3-15Z'],
  ['quads', 'M38 129c3 7 5 15 8 24 3 9 3 22 0 32-2 6-4 7-6 0-5-13-8-27-7-39Z'],
  ['adductors', 'M41 129l14 13-1 15-5 22-1-14Z'],
  ['quads', 'M52 174l-3 15-4 4-2-3 6-9Z'],
  ['calves', 'M38 204c3 7 4 16 2 25l-4 10 1-19Z'],
  ['calves', 'M47 204c1 9-1 22-5 31l1-17Z'],
];

const BACK = [
  ['traps', 'M47 45l-2 6-11 6 8 7 8 19 5 9V48Z'],
  ['rearDelts', 'M33 59c-6-2-11 0-15 4-5 4-6 11-4 15 4 0 8-3 11-7Z'],
  ['sideDelts', 'M18 64c-5 3-7 9-8 17l3 5 6-9-2-4Z'],
  ['upperBack', 'M32 65l7-5 5 11 6 14c-6 1-13-2-20-7Z'],
  ['lats', 'M30 81c6 4 12 6 20 7l-5 19-4 9-2-17Z'],
  ['lowerBack', 'M54 89v36l-10 1-2-7 5-11Z'],
  ['triceps', 'M26 77c3 4 4 9 2 14l-7 16-5-2 4-17-6 9-2-2 4-15Z'],
  ['forearms', 'M14 107c2 5 5 6 8 2-2 11-7 25-10 39l-6 2c-2-13 0-29 8-43Z'],
  ['glutes', 'M40 124c4 3 10 5 14 3l1 16c-2 7-7 11-12 10-5-1-9-5-10-9 0-7 3-14 7-20Z'],
  ['hamstrings', 'M34 147c3 4 6 7 10 8l1 18-4 20c-5-7-7-16-8-25Z'],
  ['hamstrings', 'M46 155l8-6-2 14-4 18-5 9 3-17Z'],
  ['calves', 'M38 199c1 3 3 3 5 3l-3 19-4 11-1-17Z'],
  ['calves', 'M44 202l5-4-1 15-5 16-2 2 1-13Z'],
];

function anatomyFigure(side, scores) {
  const front = side === 'Front';
  const details = front
    ? 'M46 26h5m10 0h5m-10 2-1 6 2 1m-5 5q4 2 8 0M55 50v6M45 199q-4 4-7-1m5 38-2 9M6 153l2 5m13 96 10-3'
    : 'M43 24q13-8 26 0m-22 16q9 4 18 0M56 49v75M42 236l-2 12M6 153l2 5m15 99 10-3';
  function half(mirror) {
    return `<g ${mirror ? 'transform="translate(112 0) scale(-1 1)"' : ''}>
      <path class="figure-skin" d="${BODY_HALF}" />
      ${(front ? FRONT : BACK).map(([muscle, shape]) => {
        const score = scores[muscle] || 0;
        return `<path class="figure-muscle" d="${shape}" fill="${INTENSITY_COLORS[score]}" data-anatomy="${muscle}" aria-label="${MUSCLES[muscle]}${score ? `, ${score} out of 5` : ''}"><title>${MUSCLES[muscle]}${score ? ` · ${score}/5` : ''}</title></path>`;
      }).join('')}
    </g>`;
  }
  return `<figure class="anatomy-figure"><svg viewBox="-2 0 116 264" role="img" aria-label="${side} muscle diagram">
    ${half(false)}${half(true)}
    <path class="figure-skin" d="${HEAD}" />
    <path class="figure-lines" d="${details}" />
  </svg><figcaption>${side}</figcaption></figure>`;
}

function anatomyViews(scores) {
  return `<div class="map-illustration">${anatomyFigure('Front', scores)}${anatomyFigure('Back', scores)}</div>`;
}

function muscleMap(scores) {
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1] || MUSCLES[a[0]].localeCompare(MUSCLES[b[0]]));
  return `${anatomyViews(scores)}
    <div class="intensity-legend" aria-label="Intensity scale from 1 to 5">
      <span>Intensity</span><span class="legend-number">1</span>
      ${INTENSITY_COLORS.slice(1).map(color => `<i style="--score-color:${color}"></i>`).join('')}
      <span class="legend-number">5</span>
    </div>
    ${ranked.length ? `<div class="muscle-list" aria-label="Muscle intensity scores">${ranked.map(([muscle, score]) => `
      <button type="button" class="muscle-chip" data-muscle="${muscle}" aria-pressed="false" title="${MUSCLES[muscle]} · ${score} out of 5"><i style="--score-color:${INTENSITY_COLORS[score]}"></i>${MUSCLES[muscle]}<span>${score}</span></button>`).join('')}</div>` : '<p class="map-empty">No muscles logged for this day.</p>'}`;
}

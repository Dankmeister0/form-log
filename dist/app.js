'use strict';

const STORAGE_KEY = 'form-log-v1';
const $ = selector => document.querySelector(selector);
const view = $('#view');
const dialog = $('#dialog');
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const weightNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const dayLabel = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const longDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const groupStyle = { 'Upper body': 'upper', 'Lower body': 'lower', Core: 'core', 'Full body': 'full', Cardio: 'cardio' };
const groupIcon = { 'Upper body': 'logo', 'Lower body': 'activity', Core: 'stack', 'Full body': 'weight', Cardio: 'activity' };

let storageUnavailable = false;
let localState = readStorage();
let state = localState;
const syncAvailable = firebaseConfigured && ['http:', 'https:'].includes(location.protocol);
let syncStarting = syncAvailable;
let firebaseSync;
let cloudAccount;
let accountBusy = false;
let syncError = '';
let selectedDate = dateKey(new Date());
let calendarMonth = monthStart(dateFromKey(selectedDate));
let libraryQuery = '';
let libraryFilter = 'All exercises';
let libraryMuscle = '';
let progressExercise = '';
let cardioChartMetric = 'duration';
let entryDraft = null;
let lastDialogTrigger = null;
let toastTimer;
const examples = makeExamples(new Date());

function readStorage() {
  let raw;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    storageUnavailable = true;
  }
  if (raw) {
    try {
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.entries)) return { entries: data.entries, demo: data.demo === true, unit: data.unit === 'kg' ? 'kg' : 'lb' };
    } catch {
      // A malformed saved value cannot be read as a workout log.
    }
  }
  return { entries: [], demo: true, unit: 'lb' };
}

function updateStorage(change) {
  if (!canChangeLog()) return;
  if (cloudAccount) {
    saveCloudChange(change);
    return;
  }
  const current = storageUnavailable ? localState : readStorage();
  localState = state = { ...current, ...change(current) };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  render();
}

function canChangeLog() {
  return !syncStarting && (!cloudAccount || (cloudAccount.snapshot && !cloudAccount.readError));
}

function renderStorageStatus() {
  const account = cloudAccount;
  const warning = $('#storage-warning');
  const storageError = !account && storageUnavailable ? 'Browser storage is unavailable. Changes will last until you close or reload this page.' : '';
  const message = [storageError, account?.readError, syncError].filter(Boolean).join(' ');
  warning.textContent = message;
  warning.hidden = !message;
  $('.page-heading [data-action="add"]').disabled = !canChangeLog();
  $('#demo-panel [data-action="start"]').disabled = !canChangeLog();
  if (!syncAvailable) return;

  const panel = $('#sync-panel');
  const button = $('#sync-account');
  const email = $('#sync-email');
  const status = $('#sync-status');
  const importButton = $('#sync-import');
  const snapshot = account?.snapshot;
  panel.hidden = false;
  $('.storage-line').hidden = Boolean(firebaseSync);
  button.disabled = !firebaseSync || syncStarting || accountBusy || Boolean(account?.importing);
  button.textContent = account ? 'Sign out' : 'Sign in with Google';
  email.hidden = !account;
  email.textContent = account?.user.email || '';
  let statusText = syncStarting ? 'Connecting to Firebase…' : 'Sync workouts across devices';
  if (account) {
    if (account.readError) statusText = 'Sync unavailable';
    else if (!snapshot) statusText = 'Loading workouts…';
    else if (account.importing) statusText = 'Importing workouts…';
    else if (snapshot.fromCache) statusText = snapshot.pending || account.saving ? 'Changes waiting to sync' : 'Waiting for connection';
    else if (snapshot.pending || account.saving) statusText = 'Syncing workouts…';
    else statusText = 'Synced';
  }
  if (status.textContent !== statusText) status.textContent = statusText;
  importButton.hidden = !snapshot || (!account.importing && !localWorkoutsToImport(account).length);
  importButton.disabled = accountBusy || Boolean(account?.importing || account?.readError || snapshot?.fromCache);
}

async function startFirebase() {
  try {
    firebaseSync = await connectFirebase();
    firebaseSync.observeUser(setCloudUser);
  } catch (error) {
    syncStarting = false;
    syncError = 'Google sync could not start. Reload the page to try again.';
    console.error('Firebase initialization failed', error);
    renderStorageStatus();
  }
}

function setCloudUser(user) {
  syncStarting = false;
  syncError = '';
  cloudAccount?.stop();
  if (user || cloudAccount) {
    if (dialog.open) dialog.close();
    clearToast();
  }
  cloudAccount = null;
  state = localState;
  if (user) {
    const account = { user, log: firebaseSync.logFor(user.uid), snapshot: null, saving: 0 };
    cloudAccount = account;
    state = { entries: [], demo: false, unit: 'lb' };
    account.stop = account.log.watch(snapshot => {
      if (cloudAccount !== account) return;
      account.snapshot = snapshot;
      if (state.entries === snapshot.entries && state.unit === snapshot.unit) {
        renderStorageStatus();
        return;
      }
      state = { ...state, entries: snapshot.entries, unit: snapshot.unit };
      const focusId = view.contains(document.activeElement) ? document.activeElement.id : '';
      if (location.hash === '#library') renderStorageStatus();
      else render();
      if (focusId) document.getElementById(focusId)?.focus();
    }, error => {
      if (cloudAccount !== account) return;
      account.readError = error.code === 'permission-denied'
        ? 'Firestore denied access. Check the database rules and reload the page.'
        : 'Workouts could not be loaded. Reload the page to try again.';
      console.error('Firestore listener failed', error);
      renderStorageStatus();
    });
  }
  render();
}

async function toggleGoogleAccount() {
  if (!firebaseSync || accountBusy) return;
  const signingOut = Boolean(cloudAccount);
  accountBusy = true;
  syncError = '';
  renderStorageStatus();
  try {
    if (signingOut) await firebaseSync.signOut();
    else await firebaseSync.signIn();
  } catch (error) {
    if (error.code === 'auth/popup-blocked') syncError = 'Allow pop-ups for this site, then try signing in again.';
    else if (error.code === 'auth/unauthorized-domain') syncError = 'This site needs to be added to Firebase Authentication’s authorized domains.';
    else if (error.code !== 'auth/popup-closed-by-user' && error.code !== 'auth/cancelled-popup-request') {
      syncError = signingOut ? 'Could not sign out. Try again.' : 'Google sign-in failed. Try again.';
      console.error('Firebase authentication failed', error);
    }
  } finally {
    accountBusy = false;
    renderStorageStatus();
  }
}

async function saveCloudChange(change) {
  const account = cloudAccount;
  account.saving += 1;
  syncError = '';
  try {
    const next = { ...state, ...change(state) };
    const saving = account.log.save(state, next);
    if (saving) {
      state = next;
      render();
    }
    await saving;
  } catch (error) {
    if (cloudAccount === account) syncError = 'A workout change could not be saved to Firebase. Try making the change again.';
    console.error('Firestore write failed', error);
  } finally {
    account.saving -= 1;
    if (cloudAccount === account) renderStorageStatus();
  }
}

function localWorkoutsToImport(account) {
  return localState.entries.filter(entry => !account.snapshot.knownIds.has(entry?.id) && isSyncableWorkout(entry));
}

async function importLocalWorkouts() {
  const account = cloudAccount;
  if (!account?.snapshot || account.snapshot.fromCache || account.importing) return;
  const workouts = localWorkoutsToImport(account);
  if (!workouts.length) return;
  account.importing = true;
  syncError = '';
  renderStorageStatus();
  try {
    await account.log.importWorkouts(workouts, localState.unit);
    if (cloudAccount === account) showToast('Local workouts imported');
  } catch (error) {
    if (cloudAccount === account) syncError = 'The import could not finish. Your local workouts are still on this device. Try importing again.';
    console.error('Firestore import failed', error);
  } finally {
    account.importing = false;
    if (cloudAccount === account) renderStorageStatus();
  }
}

function dateKey(date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function dateFromKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(12, 0, 0, 0);
  return date;
}

function monthStart(date) {
  const start = new Date(date);
  start.setDate(1);
  return start;
}

function dayOffset(date, offset) {
  const target = new Date(date);
  target.setDate(target.getDate() + offset);
  return target;
}

function makeExamples(today) {
  const sessions = [
    [['bench-press', 135, 8], ['incline-press', 45, 10], ['pushdown', 35, 12]],
    [['back-squat', 175, 8], ['rdl', 135, 10], ['calf-raise', 30, 15]],
    [['lat-pulldown', 90, 10], ['dumbbell-row', 45, 10], ['curl', 25, 12]],
    [['goblet-squat', 50, 10], ['leg-curl', 70, 12], ['hip-thrust', 125, 10]],
  ];
  const strength = [0, 3, 6, 10, 13, 17, 20, 24, 28, 31, 35, 38].flatMap((offset, index) =>
    sessions[index % sessions.length].map(([exercise, weight, reps], row) => {
      const load = weight - 5 * Math.floor(index / sessions.length);
      return { id: `example-${index}-${row}`, date: dateKey(dayOffset(today, -offset)), exercise, unit: 'lb',
        sets: [{ weight: load, reps }, { weight: load, reps }, { weight: load, reps: reps - 2 }] };
    })
  );
  const cardio = [[1, 'running', 30, 6], [8, 'rowing', 18, 115], [15, 'running', 25, 5.5]].map(([offset, exercise, minutes, workload]) => ({
    id: `example-cardio-${offset}`, date: dateKey(dayOffset(today, -offset)), exercise, unit: 'lb', cardio: { minutes, bodyWeight: 150, workload },
  }));
  return [...strength, ...cardio];
}

function entries() {
  return state.demo ? examples : state.entries;
}

function entriesOn(key) {
  return entries().filter(entry => entry.date === key);
}

function historyFor(exercise) {
  return entries().filter(entry => entry.exercise === exercise).sort((a, b) => a.date.localeCompare(b.date));
}

function converted(weight, from, to = state.unit) {
  if (from === to) return weight;
  return from === 'lb' ? weight * 0.45359237 : weight / 0.45359237;
}

function convertedDistance(distance, from, to) {
  if (from === to) return distance;
  return from === 'lb' ? distance * KILOMETERS_PER_MILE : distance / KILOMETERS_PER_MILE;
}

function entryVolume(entry) {
  if (entry.cardio || TIMED_EXERCISES.has(entry.exercise)) return 0;
  return entry.sets.reduce((sum, set) => sum + converted(set.weight, entry.unit) * set.reps, 0);
}

function countSets(logs) {
  return logs.reduce((total, entry) => total + (entry.sets?.length || 0), 0);
}

function cardioMinutes(logs) {
  return logs.reduce((total, entry) => total + (entry.cardio?.minutes || 0), 0);
}

function entryCalories(entry) {
  return estimateCardioCalories(entry.exercise, entry.cardio, entry.unit);
}

function totalCalories(logs) {
  const estimates = logs.map(entryCalories);
  return estimates.some(value => value === null) ? null : estimates.reduce((total, value) => total + value, 0);
}

function calorieLabel(calories) {
  return calories === null ? '—' : `≈ ${number.format(Math.round(calories))} kcal`;
}

function workloadLabel(entry) {
  const { workload } = entry.cardio;
  if (workload == null) return '';
  const profile = CARDIO_PROFILES[entry.exercise];
  if (profile.options) return profile.options[workload].label;
  if (profile.measure === 'difficulty') return `Level ${number.format(workload)}`;
  const { unit } = workloadField(profile, entry.unit);
  return `${weightNumber.format(workload)} ${unit}`;
}

function runDistanceUnit(unit) {
  return unit === 'kg' ? 'km' : 'mi';
}

function runDistanceLabel(entry) {
  if (entry.exercise !== 'running') return '';
  const distance = entry.cardio.distance ?? calculateRunMetric('distance', entry.cardio);
  return distance === null ? '' : `${weightNumber.format(distance)} ${runDistanceUnit(entry.unit)}`;
}

function barUseLabel(barHeld) {
  return barHeld ? 'Held the bar' : 'No bar';
}

function combinedMuscles(dayEntries) {
  const scores = {};
  dayEntries.forEach(entry => Object.entries(EXERCISE_BY_ID[entry.exercise].muscles).forEach(([muscle, score]) => {
    scores[muscle] = Math.max(scores[muscle] || 0, score);
  }));
  return scores;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function actionIcon(action, name, label, data = '') {
  return `<button class="icon-button" type="button" data-action="${action}" ${data} aria-label="${label}" title="${label}">${icon(name)}</button>`;
}

function help(id, message) {
  return `<span class="tooltip-wrap"><button type="button" class="info-button" aria-label="About ${id.replaceAll('-', ' ')}" aria-describedby="${id}-tooltip">${icon('info')}</button><span class="tooltip" id="${id}-tooltip" role="tooltip">${message}</span></span>`;
}

function groupChip(group, text = group) {
  return `<span class="group-chip ${groupStyle[group] || 'mixed'}">${text}</span>`;
}

function statCard([image, label, value, unit, tooltip]) {
  return `<div class="card stat"><div class="stat-icon">${icon(image)}</div><div class="stat-copy"><span>${label}</span><strong>${value}${unit ? `<small>${unit}</small>` : ''}</strong></div>${tooltip || ''}</div>`;
}

function render() {
  const route = ['calendar', 'library', 'progress'].find(name => location.hash === `#${name}`) || 'calendar';
  for (const name of ['calendar', 'library', 'progress']) {
    const link = $(`#nav-${name}`);
    if (name === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#page-title').textContent = { calendar: 'Training log', library: 'Exercise library', progress: 'Progress' }[route];
  $('#demo-panel').hidden = !state.demo;
  renderStorageStatus();
  if (route === 'library') renderLibrary();
  else if (route === 'progress') renderProgress();
  else renderCalendar();
}

function renderCalendar() {
  const monthly = entries().filter(entry => entry.date.startsWith(dateKey(calendarMonth).slice(0, 7)));
  const daily = entriesOn(selectedDate);
  const sessionCount = new Set(monthly.map(entry => entry.date)).size;
  const setCount = countSets(monthly);
  const volume = monthly.reduce((total, entry) => total + entryVolume(entry), 0);
  const minutes = cardioMinutes(monthly);
  const stats = [['calendar', 'Workout days', number.format(sessionCount)]];
  if (setCount || !minutes) stats.push(
    ['stack', 'Sets logged', number.format(setCount)],
    ['weight', 'Training volume', number.format(volume), state.unit, help('training-volume', 'Total external weight × reps across your strength sets this month. Timed sets are excluded.')],
  );
  if (minutes) stats.push(['clock', 'Cardio time', number.format(minutes), 'min']);
  if (minutes && !setCount) {
    const calories = totalCalories(monthly);
    stats.push(['activity', 'Est. cardio calories', calories === null ? '—' : number.format(Math.round(calories)), calories === null ? '' : 'kcal',
      help('monthly-calories', 'The monthly total appears when every cardio entry has a calorie estimate.')]);
  }
  view.innerHTML = `<div class="stat-grid${stats.length === 4 ? ' stat-grid-four' : ''}" aria-label="Monthly totals">
    ${stats.map(statCard).join('')}
  </div>
  <div class="calendar-layout">
    <div class="calendar-column">
      <section class="card calendar-card" aria-labelledby="calendar-month">
        <div class="section-title calendar-heading"><h2 id="calendar-month">${monthLabel.format(calendarMonth)}</h2><div class="month-controls">
          <button class="button subtle today-button" type="button" data-action="today">Today</button>
          ${actionIcon('previous-month', 'left', 'Previous month')}${actionIcon('next-month', 'right', 'Next month')}
        </div></div>
        ${calendarGrid()}
      </section>
      ${sessionCard(daily)}
    </div>
    <section class="card muscle-card" aria-labelledby="day-map-title">
      <div class="section-title map-title"><div><h2 id="day-map-title">Muscle map</h2><p>${dayLabel.format(dateFromKey(selectedDate))}</p></div>${help('daily-intensity', 'The map shows the highest intensity each muscle receives across the exercises logged for this day.')}</div>
      <div class="map-content">${muscleMap(combinedMuscles(daily))}</div>
    </section>
  </div>`;
}

function calendarGrid() {
  const month = calendarMonth.getMonth();
  const leading = (calendarMonth.getDay() + 6) % 7;
  const end = dayOffset(calendarMonth, 31);
  end.setDate(1);
  const days = dayOffset(end, -1).getDate();
  const weeks = Math.ceil((days + leading) / 7);
  const today = dateKey(new Date());
  const byDate = Map.groupBy(entries(), entry => entry.date);
  const cells = Array.from({ length: weeks * 7 }, (_, index) => {
    const day = dayOffset(calendarMonth, index - leading);
    const key = dateKey(day);
    const logs = byDate.get(key) || [];
    const groups = new Set(logs.map(log => EXERCISE_BY_ID[log.exercise].group));
    const group = groups.size === 1 ? [...groups][0] : 'Mixed';
    const isSelected = key === selectedDate;
    const tag = key === today ? ' aria-current="date"' : '';
    const text = `${dayLabel.format(day)}${logs.length ? `, ${group.toLowerCase()}, ${logs.length} ${logs.length === 1 ? 'exercise' : 'exercises'} logged` : ''}`;
    return `<button type="button" class="calendar-day${day.getMonth() !== month ? ' outside' : ''}${key === today ? ' today' : ''}${isSelected ? ' selected' : ''}" data-action="day" data-date="${key}" aria-label="${text}" aria-pressed="${isSelected}"${tag}>
      <span class="day-number">${day.getDate()}</span>${logs.length ? groupChip(group) : ''}</button>`;
  });
  return `<div class="weekdays" aria-hidden="true">${weekdayLabels.map(day => `<span>${day}</span>`).join('')}</div><div class="calendar-grid" aria-label="Calendar days">${cells.join('')}</div>`;
}

function sessionCard(daily) {
  const setCount = countSets(daily);
  const minutes = cardioMinutes(daily);
  const summary = [`${daily.length} ${daily.length === 1 ? 'exercise' : 'exercises'}`];
  if (setCount) summary.push(`${setCount} ${setCount === 1 ? 'set' : 'sets'}`);
  if (minutes) summary.push(`${number.format(minutes)} min cardio`);
  return `<section class="card session-card" aria-labelledby="session-title">
    <div class="section-title session-title"><div><h2 id="session-title">${dayLabel.format(dateFromKey(selectedDate))}</h2>${daily.length ? `<p>${summary.join(' · ')}</p>` : ''}</div><button class="button subtle" type="button" data-action="add">${icon('plus')} Add exercise</button></div>
    ${daily.length ? `<div class="session-list">${daily.map(sessionRow).join('')}</div>` : `<div class="empty-row">${icon('calendar')}<span>Nothing logged for this day.</span></div>`}
  </section>`;
}

function sessionRow(entry) {
  const exercise = EXERCISE_BY_ID[entry.exercise];
  let summary;
  let value;
  if (entry.cardio) {
    const barUse = entry.cardio.barHeld == null ? '' : barUseLabel(entry.cardio.barHeld);
    summary = [`${number.format(entry.cardio.minutes)} min`, workloadLabel(entry), runDistanceLabel(entry), barUse].filter(Boolean).join(' · ');
    const calories = entryCalories(entry);
    value = calories === null ? '' : `<strong class="session-load" title="Estimated total calories">${calorieLabel(calories)}</strong>`;
  } else {
    const timed = TIMED_EXERCISES.has(exercise.id);
    const peak = Math.max(...entry.sets.map(set => set.weight));
    const heaviest = peak ? `${weightNumber.format(peak)} ${entry.unit}` : exercise.equipment === 'Bodyweight' ? 'Bodyweight' : 'Unweighted';
    summary = entry.sets.map(set => `${set.reps}${timed ? 's' : ' reps'}`).join(' · ');
    value = `<strong class="session-load" title="Heaviest set">${heaviest}</strong>`;
  }
  return `<div class="session-row"><button class="session-exercise" type="button" data-action="detail" data-id="${exercise.id}" data-entry="${entry.id}">
    <span class="exercise-icon ${groupStyle[exercise.group]}">${icon(groupIcon[exercise.group])}</span><span><strong>${exercise.name}</strong><small>${summary}</small></span></button>
    ${value}${state.demo ? '' : actionIcon('edit', 'edit', `Edit ${exercise.name}`, `data-entry="${entry.id}"`)}</div>`;
}

function renderLibrary() {
  const filters = ['All exercises', ...Object.keys(groupStyle)];
  const muscles = Object.entries(MUSCLES).sort((a, b) => a[1].localeCompare(b[1]));
  view.innerHTML = `<div class="library-controls">
    <label class="search-control">${icon('search')}<span class="sr-only">Search exercises, equipment, or muscles</span><input id="exercise-search" type="search" placeholder="Search exercises…" value="${escapeHTML(libraryQuery)}"></label>
    <div class="filter-group" aria-label="Filter exercises">${filters.map(filter => `<button type="button" class="button filter" data-action="filter" data-filter="${filter}" aria-pressed="${libraryFilter === filter}">${filter}</button>`).join('')}</div>
  </div>
  <div class="library-layout">
    <section class="card library-map" aria-labelledby="library-map-title">
      <div class="section-title map-title"><div><h2 id="library-map-title">Muscle map</h2><p>Select a muscle to find exercises.</p></div>${help('muscle-intensity', 'Intensity ranges from 1 for light assistance to 5 for primary work.')}</div>
      <div class="map-content">
        ${anatomyViews({})}
        <label class="library-muscle-control">Muscle<span class="select-wrap"><select id="library-muscle" aria-controls="library-results"><option value="">All muscles</option>${muscles.map(([key, name]) => `<option value="${key}">${name}</option>`).join('')}</select>${icon('down')}</span></label>
      </div>
    </section>
    <div><p class="result-count" id="library-count" role="status"></p><div id="library-results"></div></div>
  </div>`;
  selectLibraryMuscle(libraryMuscle);
}

function selectLibraryMuscle(muscle) {
  libraryMuscle = muscle;
  $('#library-muscle').value = muscle;
  const map = $('.library-map .map-illustration');
  map.classList.toggle('muscle-focused', Boolean(muscle));
  map.querySelectorAll('[data-anatomy]').forEach(part => part.classList.toggle('figure-focused', part.dataset.anatomy === muscle));
  renderLibraryResults();
}

function renderLibraryResults() {
  const query = libraryQuery.trim().toLowerCase().split(/\s+/);
  const filtered = EXERCISES.filter(exercise => {
    if (libraryMuscle && !exercise.muscles[libraryMuscle]) return false;
    const searchable = [exercise.name, exercise.group, exercise.equipment, ...Object.keys(exercise.muscles).map(muscle => MUSCLES[muscle])].join(' ').toLowerCase();
    return (libraryFilter === 'All exercises' || exercise.group === libraryFilter) && query.every(word => searchable.includes(word));
  });
  const muscleLabel = libraryMuscle ? MUSCLES[libraryMuscle] : '';
  if (libraryMuscle) filtered.sort((a, b) => b.muscles[libraryMuscle] - a.muscles[libraryMuscle] || a.name.localeCompare(b.name));
  $('#library-count').textContent = `${filtered.length} ${filtered.length === 1 ? 'exercise' : 'exercises'}${muscleLabel ? ` for ${muscleLabel}` : ''}`;
  $('#library-results').innerHTML = filtered.length ? `<div class="library-grid">${filtered.map(exercise => {
    const photo = EXERCISE_PHOTOS[exercise.id];
    const score = exercise.muscles[libraryMuscle];
    const muscles = libraryMuscle
      ? `<span><i style="--score-color:${INTENSITY_COLORS[score]}"></i>${muscleLabel} intensity <strong>${score}/5</strong></span>`
      : Object.entries(exercise.muscles).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([muscle, rating]) => `<span><i style="--score-color:${INTENSITY_COLORS[rating]}"></i>${MUSCLES[muscle]}</span>`).join('');
    return `<button type="button" class="card library-card" data-action="detail" data-id="${exercise.id}">
      ${photo ? `<img class="library-photo" src="exercise-images/${exercise.id}.jpg" width="320" height="200" loading="lazy" decoding="async" alt="">` : ''}
      <span class="library-card-top">${photo ? '' : `<span class="exercise-icon ${groupStyle[exercise.group]}">${icon(groupIcon[exercise.group])}</span>`}${groupChip(exercise.group)}</span>
      <strong>${exercise.name}</strong><span class="equipment-label">${exercise.equipment}</span>
      <span class="library-muscles">${muscles}</span>
    </button>`;
  }).join('')}</div>` : '<div class="card empty-state">No exercises match your filters.</div>';
}

function peakCardioIntensity(logs, profile, optionKeys) {
  const values = logs.flatMap(entry => {
    const { workload } = entry.cardio;
    if (optionKeys.length) {
      const rank = optionKeys.indexOf(workload);
      return rank < 0 ? [] : [rank];
    }
    if (!Number.isFinite(workload) || workload <= 0) return [];
    return [profile.measure === 'speed' ? convertedDistance(workload, entry.unit, state.unit) : workload];
  });
  return values.length ? Math.max(...values) : null;
}

function renderProgress() {
  const seen = [...new Set(entries().map(entry => entry.exercise))].map(id => EXERCISE_BY_ID[id]).sort((a, b) => a.name.localeCompare(b.name));
  if (!seen.length) {
    view.innerHTML = `<section class="card empty-state"><span class="exercise-icon upper">${icon('chart')}</span><h2>No exercises logged yet</h2><button type="button" class="button primary" data-action="add">${icon('plus')} Log exercise</button></section>`;
    return;
  }
  if (!seen.some(exercise => exercise.id === progressExercise)) progressExercise = seen.find(exercise => exercise.id === 'bench-press')?.id || seen[0].id;
  const history = historyFor(progressExercise);
  const profile = CARDIO_PROFILES[progressExercise];
  const isCardio = Boolean(profile);
  const showIntensity = Boolean(profile?.measure) && cardioChartMetric === 'intensity';
  const field = showIntensity ? workloadField(profile, state.unit) : null;
  const optionKeys = showIntensity && profile.options ? Object.keys(profile.options) : [];
  const categories = optionKeys.map(key => profile.options[key].label);
  const timed = TIMED_EXERCISES.has(progressExercise);
  const weighted = !isCardio && history.some(entry => entry.sets.some(set => set.weight > 0));
  const metric = field?.label ?? (isCardio ? 'Duration' : weighted ? 'Heaviest set' : timed ? 'Longest set' : 'Most reps per set');
  const metricUnit = field ? (field.unit || '') : isCardio ? 'min' : weighted ? state.unit : timed ? 's' : 'reps';
  const daily = [...Map.groupBy(history, entry => entry.date)].map(([date, logs]) => {
    if (isCardio) {
      const duration = cardioMinutes(logs);
      const value = showIntensity ? peakCardioIntensity(logs, profile, optionKeys) : duration;
      return { date, count: logs.length, duration, value, calories: totalCalories(logs) };
    }
    const values = logs.flatMap(log => log.sets.map(set => weighted ? converted(set.weight, log.unit) : set.reps));
    return { date, count: values.length, value: Math.max(...values) };
  });
  const measured = daily.filter(point => point.value !== null);
  const best = measured.length ? Math.max(...measured.map(point => point.value)) : null;
  const latest = measured.at(-1)?.value ?? null;
  const formatValue = value => value === null ? '—' : (categories[value] ?? weightNumber.format(value));
  const valueWithUnit = value => `${formatValue(value)}${value !== null && metricUnit ? ` ${metricUnit}` : ''}`;
  const stats = [
    [showIntensity ? 'activity' : isCardio ? 'clock' : 'weight', showIntensity ? 'Highest recorded' : isCardio ? 'Longest day' : 'Personal best', formatValue(best), best === null ? '' : metricUnit],
    ['activity', showIntensity ? 'Latest recorded' : isCardio ? 'Latest day' : 'Latest session', formatValue(latest), latest === null ? '' : metricUnit],
    ['calendar', 'Workout days', daily.length],
  ];
  const showSpeedUnits = showIntensity && profile.measure === 'speed';
  const unitOptions = showSpeedUnits ? { lb: 'Miles per hour (mph)', kg: 'Kilometers per hour (km/h)' } : { lb: 'Pounds (lb)', kg: 'Kilograms (kg)' };
  const unitSelect = !isCardio || showSpeedUnits ? `<label>Display units<span class="select-wrap"><select id="display-unit">${Object.entries(unitOptions).map(([unit, label]) => `<option value="${unit}" ${state.unit === unit ? 'selected' : ''}>${label}</option>`).join('')}</select>${icon('down')}</span></label>` : '';
  const chartTitle = isCardio && !showIntensity ? 'Daily duration' : `${metric} over time`;
  const metricSwitch = profile?.measure ? `<div class="chart-metric" role="group" aria-label="Cardio chart metric">${['duration', 'intensity'].map(mode => `<button type="button" class="button" data-action="chart-metric" data-metric="${mode}" aria-pressed="${cardioChartMetric === mode}">${mode === 'duration' ? 'Duration' : 'Intensity'}</button>`).join('')}</div>` : '';
  const chart = measured.length
    ? progressChart(measured, { chartTitle, formatValue, valueWithUnit, categories, wholeNumbers: showIntensity && profile.measure === 'difficulty' })
    : '<div class="empty-state">No intensity logged for this exercise yet.</div>';
  const historyRows = daily.toReversed().map(point => {
    const primary = isCardio ? `${weightNumber.format(point.duration)} min` : valueWithUnit(point.value);
    return `<tr><td>${longDate.format(dateFromKey(point.date))}</td><td>${point.count}</td><td><strong>${primary}</strong></td>
      ${showIntensity ? `<td><strong>${valueWithUnit(point.value)}</strong></td>` : ''}
      ${isCardio ? `<td>${calorieLabel(point.calories)}</td>` : ''}</tr>`;
  }).join('');
  view.innerHTML = `<div class="library-controls progress-controls"><label>Exercise<span class="select-wrap"><select id="progress-exercise">${seen.map(exercise => `<option value="${exercise.id}" ${exercise.id === progressExercise ? 'selected' : ''}>${exercise.name}</option>`).join('')}</select>${icon('down')}</span></label>
    ${unitSelect}</div>
  <div class="stat-grid" aria-label="Exercise totals">
    ${stats.map(statCard).join('')}
  </div>
  <section class="card progress-card"><div class="section-title progress-title"><div><div class="chart-heading"><h2>${chartTitle}</h2>${showIntensity ? help('chart-intensity', 'Each point shows the highest intensity you logged on that day. Days without a recorded value are omitted from the chart.') : ''}</div><p>${EXERCISE_BY_ID[progressExercise].name}</p></div>${metricSwitch}</div>${chart}</section>
  <section class="card history-card"><div class="section-title"><h2>History</h2>${isCardio ? help('history-calories', 'A daily total appears when all sessions of this exercise on that day have calorie estimates.') : ''}</div>
    <div class="history-table"><table><thead><tr><th scope="col">Date</th><th scope="col">${isCardio ? 'Sessions' : 'Sets'}</th>
      <th scope="col">${isCardio ? 'Duration' : metric}</th>${showIntensity ? `<th scope="col">${metric}</th>` : ''}${isCardio ? '<th scope="col">Est. calories</th>' : ''}
    </tr></thead><tbody>${historyRows}</tbody></table></div></section>`;
}

function progressChart(points, { chartTitle, formatValue, valueWithUnit, categories, wholeNumbers }) {
  const width = 780;
  const left = categories.length ? 104 : 60;
  const right = 750;
  const top = 20;
  const bottom = 208;
  const max = Math.max(...points.map(point => point.value));
  const min = Math.min(...points.map(point => point.value));
  const rawStep = Math.max((max - min) / 4, max * 0.05, 0.25);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const roundedStep = (Math.ceil(rawStep / magnitude / 2) * 2) * magnitude;
  const step = wholeNumbers ? Math.max(1, Math.ceil(roundedStep)) : roundedStep;
  const floor = categories.length ? 0 : Math.max(0, Math.floor(min / step) * step - step);
  const ceiling = categories.length ? Math.max(1, categories.length - 1) : Math.ceil(max / step) * step + step;
  const tickValues = categories.length
    ? categories.map((_, index) => index)
    : Array.from({ length: 5 }, (_, index) => floor + (ceiling - floor) * index / 4);
  const ticks = wholeNumbers ? [...new Set(tickValues.map(Math.round))] : tickValues;
  const first = Date.parse(points[0].date);
  const last = Date.parse(points.at(-1).date);
  const x = date => first === last ? (left + right) / 2 : left + (Date.parse(date) - first) / (last - first) * (right - left);
  const y = value => bottom - (value - floor) / (ceiling - floor) * (bottom - top);
  const coordinates = points.map(point => `${x(point.date)},${y(point.value)}`).join(' ');
  const labels = points.length <= 4 ? points : [points[0], points[Math.floor((points.length - 1) / 2)], points.at(-1)];
  return `<div class="chart-wrap"><svg class="progress-chart" viewBox="0 0 ${width} 236" role="img" aria-label="${chartTitle}. Exact values are listed in the history table.">
    <defs><linearGradient id="chart-area" x2="0" y2="1"><stop offset="0" stop-color="#bcd999" stop-opacity=".6"/><stop offset="1" stop-color="#bcd999" stop-opacity=".08"/></linearGradient></defs>
    ${ticks.map(value => `<line x1="${left}" y1="${y(value)}" x2="${right}" y2="${y(value)}"/><text x="${left - 10}" y="${y(value) + 4}" text-anchor="end">${formatValue(value)}</text>`).join('')}
    ${points.length > 1 ? `<polygon points="${x(points[0].date)},${bottom} ${coordinates} ${x(points.at(-1).date)},${bottom}" fill="url(#chart-area)"/><polyline points="${coordinates}" fill="none" stroke="#4f7d3d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
    ${points.map(point => `<circle cx="${x(point.date)}" cy="${y(point.value)}" r="5" fill="#fff" stroke="#4f7d3d" stroke-width="2.5"><title>${longDate.format(dateFromKey(point.date))} · ${valueWithUnit(point.value)}</title></circle>`).join('')}
    ${labels.map(point => `<text x="${x(point.date)}" y="${bottom + 23}" text-anchor="middle">${shortDate.format(dateFromKey(point.date))}</text>`).join('')}
  </svg></div>`;
}

function showDialog(title, body, kind, trigger) {
  dialog.className = kind;
  dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${title}</h2>${actionIcon('close', 'close', 'Close dialog')}</div>${body}`;
  if (!dialog.open) {
    lastDialogTrigger = trigger;
    dialog.showModal();
  }
  dialog.scrollTop = 0;
  (dialog.querySelector('[data-initial-focus]') || dialog.querySelector('[data-action="close"]')).focus();
}

function showDetail(id, entryId, trigger) {
  const exercise = EXERCISE_BY_ID[id];
  const photo = EXERCISE_PHOTOS[id];
  const entry = entries().find(item => item.id === entryId);
  showDialog(exercise.name, `<div class="detail-layout">
    <div class="detail-instructions">
      <div class="detail-meta">${groupChip(exercise.group)}<span>${exercise.equipment}</span></div>
      ${photo ? `<figure class="detail-photo">
        <img src="exercise-images/${id}.jpg" width="640" height="480" decoding="async" alt="${escapeHTML(exercise.name)} demonstration">
        <figcaption>Photo source · <a href="${escapeHTML(photo.source)}" target="_blank" rel="noopener noreferrer">${escapeHTML(photo.credit)}</a></figcaption>
      </figure>` : ''}
      <h3>How to do it</h3><p>${exercise.description}</p>
      ${entry ? entryDetails(entry) : ''}
      <button type="button" class="button primary" data-action="${entry && !state.demo ? 'edit' : 'add'}" data-id="${id}" ${entry ? `data-entry="${entry.id}"` : ''}>${icon(entry && !state.demo ? 'edit' : 'plus')}${entry && !state.demo ? 'Edit entry' : 'Log exercise'}</button>
    </div>
    <section class="detail-map"><div class="section-title"><h3>Muscle map</h3>${help('exercise-intensity', "The 1–5 scores describe each muscle's role in the movement, from light assistance to primary work.")}</div>${muscleMap(exercise.muscles)}</section>
  </div>`, 'detail-dialog', trigger);
}

function entryDetails(entry) {
  const date = longDate.format(dateFromKey(entry.date));
  if (entry.cardio) {
    const workload = workloadLabel(entry);
    const calories = entryCalories(entry);
    const rows = [['Duration', `${weightNumber.format(entry.cardio.minutes)} min`]];
    if (workload) rows.push([workloadField(CARDIO_PROFILES[entry.exercise], entry.unit).label, workload]);
    const distance = runDistanceLabel(entry);
    if (distance) rows.push(['Distance', distance]);
    if (entry.cardio.barHeld != null) rows.push(['Bar use', barUseLabel(entry.cardio.barHeld)]);
    if (entry.cardio.bodyWeight) rows.push(['Body weight', `${weightNumber.format(entry.cardio.bodyWeight)} ${entry.unit}`]);
    if (calories !== null) rows.push(['Est. calories', calorieLabel(calories)]);
    return `<div class="detail-sets"><h3>${date}</h3><dl class="cardio-details">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></div>`;
  }
  const timed = TIMED_EXERCISES.has(entry.exercise);
  return `<div class="detail-sets"><h3>${date}</h3><ol>${entry.sets.map(set => `<li><span>${number.format(set.reps)} ${timed ? 'sec' : 'reps'}</span><strong>${set.weight ? `${weightNumber.format(set.weight)} ${entry.unit}` : 'No added weight'}</strong></li>`).join('')}</ol></div>`;
}

function activeLoggingDate() {
  return !location.hash || location.hash === '#calendar' ? selectedDate : dateKey(new Date());
}

function openEntry(exerciseId, entry, trigger) {
  if (!canChangeLog()) return;
  const unit = entry?.unit || state.unit;
  const previous = state.entries.findLast(item => item.cardio?.bodyWeight);
  entryDraft = {
    id: entry?.id || '', date: entry?.date || activeLoggingDate(), exercise: exerciseId || '', unit,
    allowDurationOnlyRun: entry?.exercise === 'running' && entry.cardio?.workload == null && entry.cardio?.distance == null,
    sets: entry?.sets?.map(set => ({ ...set })) || [{ weight: '', reps: '' }],
    cardio: entry?.cardio ? { ...entry.cardio } : {
      minutes: '', bodyWeight: previous ? Number(converted(previous.cardio.bodyWeight, previous.unit, unit).toFixed(2)) : '', workload: '',
    },
  };
  const exerciseGroups = Object.keys(groupStyle).map(group => {
    const exercises = EXERCISES.filter(exercise => exercise.group === group).sort((a, b) => a.name.localeCompare(b.name));
    return `<div class="entry-exercise-group" role="group" aria-label="${group}"><p aria-hidden="true">${group}</p>${exercises.map(exercise => `
      <label class="entry-exercise-option"><input type="radio" name="exercise" value="${exercise.id}" ${exercise.id === entryDraft.exercise ? 'checked' : ''}>${escapeHTML(exercise.name)}</label>`).join('')}</div>`;
  }).join('');
  showDialog(entry ? 'Edit exercise entry' : 'Log exercise', `<form id="entry-form" class="entry-form">
    <div class="entry-exercise-picker">
      <div class="entry-exercise-heading"><label for="entry-exercise-search">Exercise</label><span id="entry-exercise-selection" hidden></span></div>
      <div class="search-control">${icon('search')}<input id="entry-exercise-search" type="search" placeholder="Search exercises…" autocomplete="off" aria-controls="entry-exercise-list" aria-describedby="entry-exercise-selection" ${entryDraft.exercise ? '' : 'data-initial-focus'}></div>
      <div class="entry-exercise-list" id="entry-exercise-list" role="radiogroup" aria-label="Exercise choices" aria-required="true">${exerciseGroups}</div>
      <p class="entry-exercise-empty" id="entry-exercise-empty" hidden>No exercises match your search.</p>
      <p class="sr-only" id="entry-exercise-status" role="status"></p>
    </div>
    <div class="form-grid"><label>Date<input type="date" name="date" required value="${entryDraft.date}"></label><label><span id="entry-unit-label">Weight unit</span><span class="select-wrap"><select name="unit"><option value="lb" ${entryDraft.unit === 'lb' ? 'selected' : ''}>Pounds (lb)</option><option value="kg" ${entryDraft.unit === 'kg' ? 'selected' : ''}>Kilograms (kg)</option></select>${icon('down')}</span></label></div>
    <fieldset class="set-fieldset" id="entry-sets"><legend>Sets</legend><div id="set-fields"></div><button class="button subtle add-set" type="button" data-action="add-set">${icon('plus')} Add set</button></fieldset>
    <fieldset class="set-fieldset" id="entry-cardio" hidden disabled><legend>Cardio session</legend><div id="cardio-fields"></div></fieldset>
    <div class="dialog-actions">${entry ? `<button type="button" class="button danger" data-action="delete">${icon('trash')} Remove entry</button>` : ''}<button type="button" class="button subtle" data-action="close">Cancel</button><button class="button primary" type="submit">${entry ? 'Save changes' : 'Save exercise'}</button></div>
  </form>`, 'entry-dialog', trigger);
  updateEntryExerciseSelection();
  renderEntryFields();
  if (exerciseId || entry) dialog.querySelector('fieldset:not([hidden]) input').focus();
}

function updateEntryExerciseSelection() {
  const exercise = EXERCISE_BY_ID[entryDraft.exercise];
  const selection = $('#entry-exercise-selection');
  selection.hidden = !exercise;
  selection.textContent = exercise ? `Selected: ${exercise.name}` : '';
  $('#entry-exercise-search').setCustomValidity(exercise ? '' : 'Choose an exercise from the list.');
}

function filterEntryExercises(search) {
  const words = search.value.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const list = $('#entry-exercise-list');
  let matches = 0;
  for (const group of list.children) {
    const previousMatches = matches;
    for (const option of group.querySelectorAll('.entry-exercise-option')) {
      const name = option.textContent.toLowerCase();
      option.hidden = !words.every(word => name.includes(word));
      if (!option.hidden) matches += 1;
    }
    group.hidden = matches === previousMatches;
  }
  list.hidden = matches === 0;
  list.scrollTop = 0;
  $('#entry-exercise-empty').hidden = matches !== 0;
  $('#entry-exercise-status').textContent = matches ? `${matches} ${matches === 1 ? 'exercise' : 'exercises'} found.` : 'No exercises match your search.';
}

function renderEntryFields() {
  const profile = CARDIO_PROFILES[entryDraft.exercise];
  const sets = $('#entry-sets');
  const cardio = $('#entry-cardio');
  const usesSpeed = profile?.measure === 'speed';
  $('#entry-unit-label').textContent = usesSpeed ? 'Units' : 'Weight unit';
  $('#entry-form [name="unit"] option[value="lb"]').textContent = usesSpeed ? 'lb / mph' : 'Pounds (lb)';
  $('#entry-form [name="unit"] option[value="kg"]').textContent = usesSpeed ? 'kg / km/h' : 'Kilograms (kg)';
  sets.hidden = sets.disabled = Boolean(profile);
  cardio.hidden = cardio.disabled = !profile;
  if (profile) renderCardioFields(profile);
  else renderSets();
}

function workloadField(profile, weightUnit) {
  const fields = {
    speed: { label: 'Average speed', unit: weightUnit === 'kg' ? 'km/h' : 'mph' },
    power: { label: 'Average power', unit: 'W' },
    cadence: { label: 'Average cadence', unit: 'skips/min' },
    pace: { label: 'Lap pace' },
    effort: { label: 'Effort' },
    difficulty: { label: 'Song difficulty', min: 1, step: 1, placeholder: 'e.g. 15' },
  };
  return fields[profile.measure];
}

function renderCardioFields(profile) {
  const { minutes, bodyWeight, workload, barHeld } = entryDraft.cardio;
  const unit = entryDraft.unit;
  const running = entryDraft.exercise === 'running';
  const field = workloadField(profile, unit);
  let workloadInput = '';
  if (profile.options) {
    workloadInput = `<label>${field.label}<span class="select-wrap"><select id="cardio-workload" name="workload"><option value="">Use default</option>${Object.entries(profile.options).map(([key, option]) => `<option value="${key}" ${workload === key ? 'selected' : ''}>${option.label}</option>`).join('')}</select>${icon('down')}</span></label>`;
  } else if (field && !running) {
    workloadInput = `<label>${field.label}${field.unit ? ` (${field.unit})` : ''}<input type="number" id="cardio-workload" name="workload" inputmode="${field.step === 1 ? 'numeric' : 'decimal'}" min="${field.min ?? 0.01}" step="${field.step ?? 'any'}" value="${workload ?? ''}" placeholder="${field.placeholder ?? 'Optional'}"></label>`;
  }
  const barUse = profile.barEffortFactor ? `<label>Bar use<span class="select-wrap"><select id="cardio-bar-use" name="barHeld"><option value="false">${barUseLabel(false)}</option><option value="true" ${barHeld ? 'selected' : ''}>${barUseLabel(true)}</option></select>${icon('down')}</span></label>` : '';
  const explanation = profile.barEffortFactor
    ? `Use time spent playing songs, body weight, and the chart number (15 for S15 or D15). The estimate includes resting energy. Holding the bar applies an assumed ${Math.round((1 - profile.barEffortFactor) * 100)}% reduction to the energy above rest. <a href="https://www.kci.go.kr/kciportal/landing/article.kci?arti_id=ART001043313" target="_blank" rel="noopener noreferrer">Pump It Up study</a>`
    : 'Enter body weight to estimate total energy during the session, including resting energy. An empty pace or effort field uses the default for that activity. <a href="https://pacompendium.com/adult-compendium/" target="_blank" rel="noopener noreferrer">2024 Adult Compendium</a>';
  const source = help('calorie-estimate', explanation);
  const durationInput = `<label>${barUse ? 'Active play' : 'Duration'} (min)<input type="number" id="cardio-minutes" name="minutes" inputmode="decimal" min="0.01" step="any" required value="${minutes}"></label>`;
  const runUnits = { minutes: 'min', workload: field?.unit, distance: runDistanceUnit(unit) };
  const runInputs = running ? Object.entries(runMetricLabels).map(([name, label]) => {
    const value = entryDraft.cardio[name] ?? '';
    const readOnly = entryDraft.cardio.calculated === name ? ' readonly' : '';
    return `<label>${label} (${runUnits[name]})<input type="number" id="cardio-${name}" name="${name}" inputmode="decimal" min="0" step="any" value="${escapeHTML(value)}" aria-describedby="run-hint"${readOnly}></label>`;
  }).join('') : '';
  const form = $('#entry-form');
  $('#cardio-fields').innerHTML = `${running ? '<p class="run-hint" id="run-hint" role="status"></p>' : ''}<div class="form-grid">
    ${running ? runInputs : durationInput}
    <label>Body weight (${unit})<input type="number" id="cardio-body-weight" name="bodyWeight" inputmode="decimal" min="0.01" step="any" value="${bodyWeight ?? ''}" placeholder="Optional"></label>
    ${workloadInput}${barUse}
  </div><div class="calorie-preview"><span>Est. calories ${source}</span><output id="calorie-estimate" for="cardio-minutes cardio-body-weight${field ? ' cardio-workload' : ''}${running ? ' cardio-distance' : ''}${barUse ? ' cardio-bar-use' : ''}"></output></div>`;
  if (running) updateRunFields(form);
  updateCaloriePreview(form);
}

function updateRunFields(form) {
  const inputs = Object.keys(runMetricLabels).map(name => form.elements.namedItem(name));
  const previous = inputs.find(input => input.readOnly);
  const entered = inputs.filter(input => input !== previous && input.valueAsNumber > 0).slice(0, 2);
  const remaining = inputs.find(input => !entered.includes(input));
  const canCalculate = entered.length === 2;
  const values = Object.fromEntries(entered.map(input => [input.name, input.valueAsNumber]));
  const result = canCalculate ? calculateRunMetric(remaining.name, values) : null;
  const calculated = result === null ? null : remaining;
  if (previous && previous !== calculated) previous.value = '';

  for (const input of inputs) {
    input.readOnly = input === calculated;
    input.setCustomValidity(input.valueAsNumber === 0 && !input.readOnly ? 'Enter a value greater than zero.' : '');
  }
  const durationOnly = entryDraft.allowDurationOnlyRun && entered.length === 1 && entered[0].name === 'minutes';
  if (calculated) {
    calculated.value = Number(result.toPrecision(8));
  } else if (!durationOnly && remaining.validity.valid) {
    const message = canCalculate ? 'Enter values that give a valid result.' : 'Enter any two run values.';
    remaining.setCustomValidity(message);
  }
  entryDraft.cardio.calculated = calculated?.name;
  const hint = $('#run-hint');
  const message = calculated ? `${runMetricLabels[calculated.name]} calculated. Clear an entered value to change the pair.` : 'Enter any two values to calculate the third.';
  if (hint.textContent !== message) hint.textContent = message;
}

function collectCardio(fields) {
  const cardio = { minutes: fields.get('minutes'), bodyWeight: fields.get('bodyWeight'), workload: fields.get('workload'), barHeld: fields.get('barHeld') === 'true' };
  if (fields.has('distance')) {
    cardio.distance = fields.get('distance');
    const { calculated } = entryDraft.cardio;
    if (calculated) {
      cardio.calculated = calculated;
      cardio[calculated] = calculateRunMetric(calculated, cardio);
    }
  }
  return cardio;
}

function updateEntryFields(input) {
  const previousProfile = CARDIO_PROFILES[entryDraft.exercise];
  if (previousProfile) entryDraft.cardio = collectCardio(new FormData(input.form));
  else entryDraft.sets = collectSets();

  if (input.name === 'exercise') {
    if (previousProfile?.measure !== CARDIO_PROFILES[input.value]?.measure || previousProfile?.options) entryDraft.cardio.workload = '';
    delete entryDraft.cardio.distance;
    delete entryDraft.cardio.calculated;
  } else {
    const { bodyWeight, workload, distance } = entryDraft.cardio;
    const from = entryDraft.unit;
    const to = input.value;
    if (bodyWeight && from !== to) entryDraft.cardio.bodyWeight = Number(converted(Number(bodyWeight), from, to).toFixed(7));
    if (workload && from !== to && previousProfile?.measure === 'speed') {
      entryDraft.cardio.workload = Number(convertedDistance(Number(workload), from, to).toPrecision(12));
    }
    if (distance && from !== to) entryDraft.cardio.distance = Number(convertedDistance(Number(distance), from, to).toPrecision(12));
  }
  entryDraft[input.name] = input.value;
  renderEntryFields();
}

function updateCaloriePreview(form) {
  const fields = new FormData(form);
  const output = $('#calorie-estimate');
  const calories = estimateCardioCalories(fields.get('exercise'), collectCardio(fields), fields.get('unit'));
  const label = calorieLabel(calories);
  if (output.value !== label) output.value = label;
}

function renderSets() {
  const timed = TIMED_EXERCISES.has(entryDraft.exercise);
  $('#set-fields').innerHTML = `<div class="set-labels" aria-hidden="true"><span>Set</span><span>${timed ? 'Seconds' : 'Reps'}</span><span>Weight (${entryDraft.unit})</span><span></span></div>
    ${entryDraft.sets.map((set, index) => `<div class="set-row"><span class="set-index">${index + 1}</span>
      <input name="count" type="number" inputmode="numeric" min="1" max="9999" step="1" required aria-label="${timed ? 'Seconds' : 'Reps'} in set ${index + 1}" value="${set.reps}" placeholder="${timed ? '30' : '8'}">
      <input name="weight" type="number" inputmode="decimal" min="0" max="99999" step="any" aria-label="Weight in set ${index + 1}, ${entryDraft.unit}" value="${set.weight}" placeholder="0" title="Leave blank if no external weight was used">
      ${entryDraft.sets.length > 1 ? actionIcon('remove-set', 'close', `Remove set ${index + 1}`, `data-index="${index}"`) : '<span></span>'}</div>`).join('')}`;
}

function collectSets() {
  return [...dialog.querySelectorAll('.set-row')].map(row => ({ reps: row.querySelector('[name="count"]').value, weight: row.querySelector('[name="weight"]').value }));
}

function showToast(message, undo) {
  const toast = $('#toast');
  toast.innerHTML = `${icon('check')}<span>${message}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
  if (undo) toast.querySelector('button').addEventListener('click', undo, { once: true });
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(clearToast, undo ? 7000 : 3500);
}

function clearToast() {
  clearTimeout(toastTimer);
  const toast = $('#toast');
  toast.classList.remove('visible');
  toast.replaceChildren();
}

function saveEntry(form) {
  if (!canChangeLog()) return;
  const fields = new FormData(form);
  const editing = Boolean(entryDraft.id);
  if (cloudAccount && editing && !state.entries.some(entry => entry.id === entryDraft.id)) {
    dialog.close();
    showToast('This entry was already removed');
    return;
  }
  const record = { id: entryDraft.id || (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`), date: fields.get('date'), exercise: fields.get('exercise'), unit: fields.get('unit') };
  const profile = CARDIO_PROFILES[record.exercise];
  if (profile) {
    const { minutes, bodyWeight, workload, distance, calculated, barHeld } = collectCardio(fields);
    record.cardio = { minutes: Number(minutes), bodyWeight: Number(bodyWeight) || null, workload: (profile.options ? workload : Number(workload)) || null };
    if (calculated) {
      record.cardio.distance = Number(distance);
      record.cardio.calculated = calculated;
    }
    if (profile.barEffortFactor) record.cardio.barHeld = barHeld;
  } else {
    record.sets = collectSets().map(set => ({ reps: Number(set.reps), weight: Number(set.weight) }));
  }
  selectedDate = record.date;
  calendarMonth = monthStart(dateFromKey(record.date));
  dialog.close();
  updateStorage(current => ({ demo: false, unit: record.unit, entries: editing ? current.entries.map(item => item.id === record.id ? record : item) : [...current.entries, record] }));
  showToast(editing ? 'Entry updated' : 'Exercise logged');
}

function removeEntry() {
  if (!canChangeLog()) return;
  const removed = state.entries.find(item => item.id === entryDraft.id);
  if (!removed) return;
  dialog.close();
  updateStorage(current => ({ entries: current.entries.filter(item => item.id !== removed.id) }));
  showToast('Entry removed', () => {
    updateStorage(current => ({ entries: current.entries.some(item => item.id === removed.id) ? current.entries : [...current.entries, removed] }));
    showToast('Entry restored');
  });
}

function selectDate(key, focus) {
  selectedDate = key;
  calendarMonth = monthStart(dateFromKey(key));
  renderCalendar();
  if (focus) $(`.calendar-day[data-date="${key}"]`)?.focus();
}

function changeMonth(offset) {
  const newMonth = new Date(calendarMonth);
  newMonth.setMonth(newMonth.getMonth() + offset);
  const monthAfter = new Date(newMonth);
  monthAfter.setMonth(monthAfter.getMonth() + 1, 0);
  const desired = dateFromKey(selectedDate).getDate();
  newMonth.setDate(Math.min(desired, monthAfter.getDate()));
  selectDate(dateKey(newMonth), false);
  $(`[data-action="${offset < 0 ? 'previous-month' : 'next-month'}"]`).focus();
}

document.addEventListener('click', event => {
  const anatomy = event.target.closest('.library-map [data-anatomy]');
  if (anatomy) {
    const muscle = anatomy.dataset.anatomy;
    selectLibraryMuscle(libraryMuscle === muscle ? '' : muscle);
    if (libraryMuscle && matchMedia('(max-width: 750px)').matches) {
      $('#library-results').querySelector('.library-card, .empty-state').scrollIntoView({ block: 'nearest' });
    }
    return;
  }
  const muscle = event.target.closest('[data-muscle]');
  if (muscle) {
    const map = muscle.closest('.map-content, .detail-map');
    const pressed = muscle.getAttribute('aria-pressed') !== 'true';
    map.querySelectorAll('[data-muscle]').forEach(button => button.setAttribute('aria-pressed', String(pressed && button === muscle)));
    map.querySelectorAll('[data-anatomy]').forEach(part => part.classList.toggle('figure-focused', pressed && part.dataset.anatomy === muscle.dataset.muscle));
    map.classList.toggle('muscle-focused', pressed);
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, date, id, entry, filter, index, metric } = button.dataset;
  switch (action) {
    case 'day': selectDate(date, true); break;
    case 'previous-month': changeMonth(-1); break;
    case 'next-month': changeMonth(1); break;
    case 'today': selectDate(dateKey(new Date()), false); $('[data-action="today"]').focus(); break;
    case 'chart-metric':
      if (cardioChartMetric === metric) break;
      cardioChartMetric = metric;
      renderProgress();
      $(`.chart-metric [data-metric="${metric}"]`).focus();
      break;
    case 'filter':
      libraryFilter = filter;
      view.querySelectorAll('[data-filter]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      renderLibraryResults();
      break;
    case 'start':
      if (!canChangeLog()) break;
      updateStorage(() => ({ demo: false }));
      $('.page-heading button').focus();
      showToast('Your training log is ready');
      break;
    case 'sync-account': toggleGoogleAccount(); break;
    case 'sync-import': importLocalWorkouts(); break;
    case 'detail': showDetail(id, entry, button); break;
    case 'add': openEntry(id, null, button); break;
    case 'edit': {
      const record = state.entries.find(item => item.id === entry);
      if (record) openEntry(record.exercise, record, button);
      break;
    }
    case 'add-set': {
      entryDraft.sets = collectSets();
      entryDraft.sets.push({ ...entryDraft.sets.at(-1) });
      renderSets();
      dialog.querySelector('.set-row:last-child [name="count"]').focus();
      break;
    }
    case 'remove-set':
      entryDraft.sets = collectSets();
      entryDraft.sets.splice(Number(index), 1);
      renderSets();
      dialog.querySelectorAll('[name="count"]')[Math.min(Number(index), entryDraft.sets.length - 1)].focus();
      break;
    case 'delete': removeEntry(); break;
    case 'close': dialog.close(); break;
  }
});

document.addEventListener('input', event => {
  if (event.target.id === 'exercise-search') {
    libraryQuery = event.target.value;
    renderLibraryResults();
  } else if (event.target.id === 'entry-exercise-search') {
    filterEntryExercises(event.target);
  } else if (event.target.form?.id === 'entry-form' && event.target.closest('#entry-cardio:not([hidden])')) {
    if (entryDraft.exercise === 'running' && Object.hasOwn(runMetricLabels, event.target.name)) updateRunFields(event.target.form);
    updateCaloriePreview(event.target.form);
  }
});

document.addEventListener('change', event => {
  const input = event.target;
  if (input.id === 'progress-exercise') {
    progressExercise = input.value;
    renderProgress();
    $('#progress-exercise').focus();
  } else if (input.id === 'display-unit') {
    if (canChangeLog()) updateStorage(() => ({ unit: input.value }));
    else input.value = state.unit;
    $('#display-unit').focus();
  } else if (input.id === 'library-muscle') {
    selectLibraryMuscle(input.value);
  } else if (input.form?.id === 'entry-form' && ['exercise', 'unit'].includes(input.name)) {
    updateEntryFields(input);
    if (input.name === 'exercise') updateEntryExerciseSelection();
  } else if (input.matches('#cardio-fields select')) {
    updateCaloriePreview(input.form);
  }
});

document.addEventListener('submit', event => {
  if (event.target.id === 'entry-form') {
    event.preventDefault();
    saveEntry(event.target);
  }
});

document.addEventListener('keydown', event => {
  if (event.target.id === 'entry-exercise-search' && !event.isComposing && ['ArrowDown', 'Enter'].includes(event.key)) {
    event.preventDefault();
    $('#entry-exercise-list .entry-exercise-option:not([hidden]) input')?.focus();
    return;
  }
  if (!event.target.matches('.calendar-day')) return;
  const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
  if (offset === undefined) return;
  event.preventDefault();
  selectDate(dateKey(dayOffset(dateFromKey(event.target.dataset.date), offset)), true);
});

dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => {
  if (lastDialogTrigger?.isConnected) lastDialogTrigger.focus();
  else $('.page-heading button').focus();
  lastDialogTrigger = null;
  entryDraft = null;
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
window.addEventListener('storage', event => {
  if (event.key && event.key !== STORAGE_KEY) return;
  localState = readStorage();
  if (cloudAccount) renderStorageStatus();
  else {
    state = localState;
    render();
  }
});
render();
if (syncAvailable) startFirebase();

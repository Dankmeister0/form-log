'use strict';

const firebaseConfigured = ['apiKey', 'authDomain', 'projectId', 'appId'].every(key => firebaseConfig[key]);
const workoutIdPattern = /^[a-zA-Z0-9-]{1,128}$/;

function isSyncableWorkout(entry) {
  if (typeof entry?.id !== 'string' || !workoutIdPattern.test(entry.id) ||
      typeof entry.exercise !== 'string' || !Object.hasOwn(EXERCISE_BY_ID, entry.exercise) ||
      typeof entry.date !== 'string' || !/^\d{4,6}-\d{2}-\d{2}$/.test(entry.date) ||
      !Number.isFinite(dateFromKey(entry.date).getTime()) || !['lb', 'kg'].includes(entry.unit)) return false;

  const profile = Object.hasOwn(CARDIO_PROFILES, entry.exercise) ? CARDIO_PROFILES[entry.exercise] : null;
  if (!profile) {
    return Array.isArray(entry.sets) && entry.sets.length > 0 &&
      entry.sets.every(set => Number.isFinite(set?.weight) && Number.isFinite(set?.reps));
  }
  const { minutes, bodyWeight, workload, barHeld, distance, calculated } = entry.cardio ?? {};
  return Number.isFinite(minutes) && (bodyWeight == null || Number.isFinite(bodyWeight)) &&
    (workload == null || (profile.options ? typeof workload === 'string' && Object.hasOwn(profile.options, workload) : Number.isFinite(workload))) &&
    (distance == null || (entry.exercise === 'running' && Number.isFinite(distance) && distance > 0)) &&
    (calculated == null || (entry.exercise === 'running' && typeof calculated === 'string' && Object.hasOwn(runMetricLabels, calculated))) &&
    (barHeld == null || typeof barHeld === 'boolean');
}

function workoutData(entry, createdAt) {
  const { date, exercise, unit, sets, cardio } = entry;
  return { date, exercise, unit, createdAt: entry.createdAt ?? createdAt, ...(cardio ? { cardio } : { sets }) };
}

async function connectFirebase() {
  const [{ initializeApp }, authSdk, firestore] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js'),
  ]);
  const { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } = authSdk;
  const { collection, doc, initializeFirestore, onSnapshot, persistentLocalCache, persistentMultipleTabManager, runTransaction, writeBatch } = firestore;
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });

  function logFor(uid) {
    const workouts = collection(db, 'users', uid, 'workouts');
    const preferences = doc(db, 'users', uid, 'settings', 'log');

    function watch(onChange, onError) {
      let workoutMetadata, preferenceMetadata;
      let entries = [];
      let knownIds = new Set();
      let unit = 'lb';

      function publish() {
        if (!workoutMetadata || !preferenceMetadata) return;
        onChange({ entries, knownIds, unit,
          fromCache: workoutMetadata.fromCache || preferenceMetadata.fromCache,
          pending: workoutMetadata.hasPendingWrites || preferenceMetadata.hasPendingWrites,
        });
      }

      const stopWorkouts = onSnapshot(workouts, { includeMetadataChanges: true }, snapshot => {
        workoutMetadata = snapshot.metadata;
        if (snapshot.docChanges().length) {
          knownIds = new Set(snapshot.docs.map(record => record.id));
          entries = snapshot.docs.map(record => ({ ...record.data(), id: record.id }))
            .filter(entry => entry.deleted !== true && isSyncableWorkout(entry))
            .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
        }
        publish();
      }, onError);
      const stopPreferences = onSnapshot(preferences, { includeMetadataChanges: true }, snapshot => {
        preferenceMetadata = snapshot.metadata;
        unit = snapshot.data()?.unit === 'kg' ? 'kg' : 'lb';
        publish();
      }, onError);

      return () => { stopWorkouts(); stopPreferences(); };
    }

    function save(previous, next) {
      const oldRecords = new Map(previous.entries.map(entry => [entry.id, entry]));
      const batch = writeBatch(db);
      let changed = previous.unit !== next.unit;
      if (changed) batch.set(preferences, { unit: next.unit });

      for (const entry of next.entries) {
        if (oldRecords.get(entry.id) !== entry) {
          batch.set(doc(workouts, entry.id), workoutData(entry, oldRecords.get(entry.id)?.createdAt ?? Date.now()));
          changed = true;
        }
        oldRecords.delete(entry.id);
      }
      // Keep only the ID of a deleted record so an old local log cannot import it again.
      for (const id of oldRecords.keys()) {
        batch.set(doc(workouts, id), { deleted: true });
        changed = true;
      }
      return changed ? batch.commit() : null;
    }

    async function importWorkouts(entries, unit) {
      const firstTime = Date.now() - entries.length;
      for (let start = 0; start < entries.length; start += 50) {
        const chunk = entries.slice(start, start + 50);
        const refs = chunk.map(entry => doc(workouts, entry.id));
        // The transaction also checks for edits and deletions from other devices.
        await runTransaction(db, async transaction => {
          const [settings, ...existing] = await Promise.all([preferences, ...refs].map(ref => transaction.get(ref)));
          if (!settings.exists()) transaction.set(preferences, { unit });
          chunk.forEach((entry, index) => {
            if (!existing[index].exists()) transaction.set(refs[index], workoutData(entry, firstTime + start + index));
          });
        });
      }
    }

    return { watch, save, importWorkouts };
  }

  return {
    observeUser: callback => onAuthStateChanged(auth, callback),
    signIn: () => signInWithPopup(auth, provider),
    signOut: () => signOut(auth),
    logFor,
  };
}

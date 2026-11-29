// The catalog uses stable IDs; trackingName preserves the original v1 history.
let preferences = { settings: {}, custom: [], routines: [], dirty: false };
let preferenceSaveQueue = Promise.resolve();
const CATALOG = window.BOWFLEX_CATALOG || [];
const LEGACY_CURL = { id: 'legacy-standing-leg-curl', name: 'Standing Leg Curl', trackingName: 'Standing Leg Curl', category: 'Leg', muscleGroups: ['Hamstrings'], musclesWorked: 'Hamstrings', custom: true, legacy: true };

function userScope() { return currentUser?.id || 'local'; }
function workoutStorageKey() {
  if (!currentUser) return STORAGE_KEY;
  const key = `${STORAGE_KEY}:${currentUser.id}`;
  // Keep the old cache intact; only its first signed-in owner can inherit it.
  const ownerKey = `${STORAGE_KEY}:legacy-owner`;
  const owner = localStorage.getItem(ownerKey);
  if (!localStorage.getItem(key) && (!owner || owner === currentUser.id)) {
    const legacy = localStorage.getItem(STORAGE_KEY);
    if (legacy) localStorage.setItem(key, legacy);
    localStorage.setItem(ownerKey, currentUser.id);
  }
  return key;
}
function preferencesKey() { return `bowflex-preferences-v2:${userScope()}`; }
function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey()));
    preferences = { settings: saved?.settings || {}, custom: Array.isArray(saved?.custom) ? saved.custom : [], routines: Array.isArray(saved?.routines) ? saved.routines : [], dirty: !!saved?.dirty };
  } catch { preferences = { settings: {}, custom: [], routines: [], dirty: false }; }
}
function allExercises() {
  const base = [...CATALOG, LEGACY_CURL, ...preferences.custom];
  const known = new Set(base.map(e => e.trackingName));
  for (const w of state.workouts) for (const item of w.items || []) {
    if (!known.has(item.exercise)) {
      base.push({ id: `history-${item.exercise}`, name: item.exercise, trackingName: item.exercise, category: 'Custom', muscleGroups: [], musclesWorked: '', custom: true, legacy: true });
      known.add(item.exercise);
    }
  }
  return base;
}
function displayName(name) { return allExercises().find(e => e.trackingName === name)?.name || name; }
function exerciseSetting(e) {
  return { active: EXERCISES.includes(e.trackingName), trackReps: false, ...preferences.settings[e.id] };
}
function persistPreferences() {
  preferences.dirty = true;
  localStorage.setItem(preferencesKey(), JSON.stringify(preferences));
  const snapshot = JSON.parse(JSON.stringify(preferences));
  const owner = currentUser?.id;
  if (!owner || !supabaseClient) return;
  preferenceSaveQueue = preferenceSaveQueue.then(async () => {
    if (currentUser?.id !== owner) return;
    const { error } = await supabaseClient.from('exercise_preferences').upsert({ user_id: owner, settings: snapshot.settings, custom_exercises: snapshot.custom, routines: snapshot.routines, updated_at: new Date().toISOString() });
    if (currentUser?.id !== owner) return;
    cloudSettingsAvailable = !error;
    if (!error && JSON.stringify(preferences.settings) === JSON.stringify(snapshot.settings) && JSON.stringify(preferences.custom) === JSON.stringify(snapshot.custom) && JSON.stringify(preferences.routines) === JSON.stringify(snapshot.routines)) {
      preferences.dirty = false;
      localStorage.setItem(preferencesKey(), JSON.stringify(preferences));
    }
    updateSyncNotice();
    updateSyncBadge();
  }).catch(e => { console.error(e); cloudSettingsAvailable = false; updateSyncNotice(); });
}
function setExerciseSetting(id, patch) {
  preferences.settings[id] = { ...preferences.settings[id], ...patch };
  persistPreferences();
}
function savedRoutines() {
  if (!Array.isArray(preferences.routines)) preferences.routines = [];
  return preferences.routines;
}
function routineExercises(routine) {
  const byId = new Map(allExercises().map(e => [e.id, e]));
  const byName = new Map(allExercises().map(e => [e.trackingName, e]));
  return (routine?.exercises || []).map(item => byId.get(item.id) || byName.get(item.trackingName)).filter(Boolean);
}
function currentRoutineSnapshot() {
  return allExercises().filter(e => exerciseSetting(e).active).map(e => ({ id: e.id, trackingName: e.trackingName }));
}
function renderRoutineControls(selectedId) {
  const select = $('routineSelect');
  if (!select) return;
  const prior = selectedId || select.value;
  const routines = savedRoutines().slice().sort((a, b) => a.name.localeCompare(b.name));
  select.innerHTML = routines.length
    ? routines.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)} (${routineExercises(r).length})</option>`).join('')
    : '<option value="">No saved routines yet</option>';
  if (routines.some(r => r.id === prior)) select.value = prior;
  const unavailable = !select.value;
  for (const id of ['loadRoutineBtn', 'updateRoutineBtn', 'renameRoutineBtn', 'duplicateRoutineBtn', 'deleteRoutineBtn']) $(id).disabled = unavailable;
}
function loadRoutine(id) {
  const routine = savedRoutines().find(r => r.id === id);
  if (!routine) return false;
  if ($('workoutView').classList.contains('active')) captureWorkoutDraft();
  const ids = new Set(routineExercises(routine).map(e => e.id));
  for (const e of allExercises()) preferences.settings[e.id] = { ...exerciseSetting(e), active: ids.has(e.id) };
  persistPreferences();
  renderWorkout($('workoutDate').value || localDateISO());
  renderRoutineControls(routine.id);
  toast(`${routine.name} loaded. Your active list was replaced.`);
  return true;
}
function setupRoutines() {
  $('saveRoutineBtn').onclick = () => {
    const exercises = currentRoutineSnapshot();
    if (!exercises.length) return toast('Choose at least one active exercise first.');
    const name = prompt('Name this routine:')?.trim();
    if (!name) return;
    if (savedRoutines().some(r => r.name.toLowerCase() === name.toLowerCase())) return toast('A routine with that name already exists.');
    const routine = { id: crypto.randomUUID(), name: name.slice(0, 80), exercises, updatedAt: new Date().toISOString() };
    savedRoutines().push(routine); persistPreferences(); renderRoutineControls(routine.id);
    toast(`${routine.name} saved.`);
  };
  $('loadRoutineBtn').onclick = () => loadRoutine($('routineSelect').value);
  $('updateRoutineBtn').onclick = () => {
    const routine = savedRoutines().find(r => r.id === $('routineSelect').value);
    const exercises = currentRoutineSnapshot();
    if (!routine || !exercises.length) return toast('Choose a routine and at least one active exercise.');
    routine.exercises = exercises; routine.updatedAt = new Date().toISOString();
    persistPreferences(); renderRoutineControls(routine.id); toast(`${routine.name} updated.`);
  };
  $('renameRoutineBtn').onclick = () => {
    const routine = savedRoutines().find(r => r.id === $('routineSelect').value);
    if (!routine) return;
    const name = prompt('Rename this routine:', routine.name)?.trim();
    if (!name || name === routine.name) return;
    if (savedRoutines().some(r => r.id !== routine.id && r.name.toLowerCase() === name.toLowerCase())) return toast('A routine with that name already exists.');
    routine.name = name.slice(0, 80); routine.updatedAt = new Date().toISOString();
    persistPreferences(); renderRoutineControls(routine.id); toast('Routine renamed.');
  };
  $('duplicateRoutineBtn').onclick = () => {
    const source = savedRoutines().find(r => r.id === $('routineSelect').value);
    if (!source) return;
    let name = `${source.name} copy`;
    let suffix = 2;
    while (savedRoutines().some(r => r.name.toLowerCase() === name.toLowerCase())) name = `${source.name} copy ${suffix++}`;
    const routine = { ...source, id: crypto.randomUUID(), name, exercises: source.exercises.map(e => ({ ...e })), updatedAt: new Date().toISOString() };
    savedRoutines().push(routine); persistPreferences(); renderRoutineControls(routine.id); populateTrendGroupSelect();
    toast(`${routine.name} created.`);
  };
  $('deleteRoutineBtn').onclick = () => {
    const id = $('routineSelect').value;
    const routine = savedRoutines().find(r => r.id === id);
    if (!routine || !confirm(`Delete the saved routine “${routine.name}”?\n\nWorkout history will not be changed.`)) return;
    preferences.routines = savedRoutines().filter(r => r.id !== id);
    persistPreferences(); renderRoutineControls(); populateTrendGroupSelect(); toast('Routine deleted.');
  };
  renderRoutineControls();
}
async function loadPreferencesFromCloud() {
  const owner = currentUser?.id;
  if (!owner) return;
  const { data, error } = await supabaseClient.from('exercise_preferences').select('settings, custom_exercises, routines').eq('user_id', owner).maybeSingle();
  if (currentUser?.id !== owner) return;
  cloudSettingsAvailable = !error;
  if (error) { updateSyncNotice(); return; }
  if (preferences.dirty) { persistPreferences(); await preferenceSaveQueue; }
  else if (data) {
    preferences = { settings: data.settings || {}, custom: data.custom_exercises || [], routines: Array.isArray(data.routines) ? data.routines : [], dirty: false };
    localStorage.setItem(preferencesKey(), JSON.stringify(preferences));
  } else { persistPreferences(); await preferenceSaveQueue; }
}
function updateSyncNotice() {
  const box = $('syncNotice');
  const pending = state.workouts.filter(w => w.pendingSync).length;
  box.classList.toggle('hidden', !currentUser || (cloudSettingsAvailable && !pending && !cloudSaveFailed && !preferences.dirty));
  if (box.classList.contains('hidden')) return;
  box.replaceChildren();
  const message = document.createElement('p');
  message.textContent = `Changes are saved on this device. ${pending ? `${pending} workout(s) waiting to sync. ` : ''}If the database update is missing, apply the latest Supabase update. Otherwise check your connection and retry.`;
  const button = document.createElement('button');
  button.className = 'outline-btn'; button.textContent = 'Retry cloud sync';
  button.onclick = async () => {
    button.disabled = true;
    try {
      for (const workout of [...state.workouts.filter(w => w.pendingSync)]) if (!await persistWorkout(workout)) break;
      await loadPreferencesFromCloud();
      updateSyncNotice();
    } catch (e) { toast('Cloud sync is still unavailable. Your local changes are kept.'); }
    finally { button.disabled = false; }
  };
  box.append(message, button);
}
function instructionsMarkup(e) {
  if (!e.images) return e.legacy ? '<p class="last-used">Existing custom exercise · No illustration in this manual.</p>' : '';
  return `<details class="exercise-guide" open><summary>Show how to do this exercise</summary>
    <p>${escapeHtml(e.musclesWorked)}</p>
    <div class="demonstration-crop"><img loading="lazy" src="${escapeHtml(e.images.instructions)}" width="1108" height="700" alt="${escapeHtml(e.name)}: starting and finishing positions"></div>
    <details><summary>Full setup, instructions and key points</summary>
      <img loading="lazy" src="${escapeHtml(e.images.instructions)}" width="1108" height="700" alt="${escapeHtml(e.name)} instructions from manual page ${e.source.printedPage}">
      <a class="image-link" href="${escapeHtml(e.images.instructions)}" target="_blank" rel="noopener">Open larger instructions</a>
      <p class="guide-text">${escapeHtml(e.setupAndKeyPoints)}</p>
    </details>
    <p class="last-used">Bowflex Xtreme 2 SE manual · Page ${e.source.printedPage}</p>
  </details>`;
}
function renderCatalog() {
  const search = $('catalogSearch').value.trim().toLowerCase();
  const category = $('categoryFilter').value;
  const muscle = $('muscleFilter').value;
  const mode = $('activeFilter').value;
  const sort = $('catalogSort').value;
  const historyMode = $('historyFilter').value || 'all';
  const history = exerciseHistory();
  const all = allExercises();
  // Rebuild options to include newly added custom groups, preserving selection.
  for (const [id, values, selected, label] of [
    ['categoryFilter', all.map(e => e.category), category, 'All types'],
    ['muscleFilter', all.flatMap(e => e.muscleGroups), muscle, 'All muscles']
  ]) {
    $(id).innerHTML = `<option value="">${label}</option>` + [...new Set(values)].sort().map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
    $(id).value = selected;
  }
  const entries = all.filter(e => {
    const active = exerciseSetting(e).active;
    return (historyMode === 'all' || (historyMode === 'performed' ? history.has(e.trackingName) : !history.has(e.trackingName))) && (!category || e.category === category) && (!muscle || e.muscleGroups.includes(muscle)) && (mode === 'all' || active === (mode === 'active')) && (!search || `${e.name} ${e.musclesWorked} ${e.movement || ''} ${e.muscleGroups.join(' ')}`.toLowerCase().includes(search));
  });
  const groupFor = e => sort === 'category' ? e.category : sort === 'muscle' ? (e.muscleGroups[0] || 'Other') : '';
  entries.sort((a,b) => (sort === 'recent' ? (history.get(b.trackingName) || '').localeCompare(history.get(a.trackingName) || '') : groupFor(a).localeCompare(groupFor(b))) || a.name.localeCompare(b.name));
  $('catalogCount').textContent = `${entries.length} shown · ${CATALOG.length} manual exercises · ${all.filter(e => exerciseSetting(e).active).length} active`;
  const list = $('catalogList'); list.replaceChildren();
  if (!entries.length) list.innerHTML = '<div class="panel">No exercises match these filters.</div>';
  let lastGroup;
  for (const e of entries) {
    const group = groupFor(e);
    if (group && group !== lastGroup) {
      const h = document.createElement('h3'); h.className = 'catalog-group'; h.textContent = group;
      list.append(h); lastGroup = group;
    }
    const setting = exerciseSetting(e);
    const card = document.createElement('article'); card.className = 'catalog-card';
    card.innerHTML = `<div class="exercise-top"><div><h3>${escapeHtml(e.name)}</h3><p class="last-used">${escapeHtml(e.category)}${e.custom ? ' · Custom' : ''}</p></div>
      <label class="toggle-label active-toggle"><input type="checkbox" class="active-check" ${setting.active ? 'checked' : ''}>Active</label></div>
      <p class="last-used">${history.has(e.trackingName) ? `Last performed: ${escapeHtml(prettyDate(history.get(e.trackingName)))}` : 'Not yet performed'}</p>
      <div class="muscle-tags">${e.muscleGroups.map(g => `<span>${escapeHtml(g)}</span>`).join('')}</div>
      <p class="muscles-description">${escapeHtml(e.musclesWorked || 'Muscle group not specified.')}</p>
      ${e.movement ? `<p class="last-used">Movement: ${escapeHtml(e.movement)}</p>` : ''}
      <label class="toggle-label"><input type="checkbox" class="catalog-reps" ${setting.trackReps ? 'checked' : ''}>Track repetitions</label>
      ${instructionsMarkup(e)}`;
    card.querySelector('.active-check').onchange = ev => { setExerciseSetting(e.id, { active: ev.target.checked }); renderCatalog(); };
    card.querySelector('.catalog-reps').onchange = ev => setExerciseSetting(e.id, { trackReps: ev.target.checked });
    list.append(card);
  }
}
function draftKey(date) { return `bowflex-draft-v2:${userScope()}:${date}`; }
function readDraft(date) { try { return JSON.parse(localStorage.getItem(draftKey(date))); } catch { return null; } }
function deleteDraft(date) { localStorage.removeItem(draftKey(date)); }
function captureWorkoutDraft() {
  const date = $('workoutDate').value;
  if (!date) return null;
  const previous = readDraft(date) || state.workouts.find(w => w.date === date);
  const visible = [...document.querySelectorAll('#exerciseList .exercise-card')].map(card => {
    const reps = card.querySelector('.reps-input').value;
    const previousItem = previous?.items?.find(i => i.exercise === card.dataset.exercise);
    return { exercise: card.dataset.exercise, weight: Number(card.querySelector('.weight-input').value || 0), completed: card.querySelector('.done-check').checked,
      reps: card.querySelector('.reps-toggle').checked ? (reps === '' ? null : Number(reps)) : (previousItem?.reps ?? null) };
  });
  const visibleNames = new Set(visible.map(i => i.exercise));
  // Preserve historical and draft entries even when their exercises are deactivated.
  const preserved = (previous?.items || []).filter(i => !visibleNames.has(i.exercise));
  const draft = { id: previous?.id, date, notes: $('workoutNotes').value, duration_seconds: timerSeconds(date), items: [...preserved, ...visible] };
  localStorage.setItem(draftKey(date), JSON.stringify(draft));
  return draft;
}
function refreshVisibleView() {
  renderHome();
  if ($('catalogView').classList.contains('active')) renderCatalog();
  if ($('trendsView').classList.contains('active')) renderTrends();
  if ($('workoutView').classList.contains('active')) renderWorkout($('workoutDate').value);
}
function setupCatalog() {
  ['catalogSearch', 'categoryFilter', 'muscleFilter', 'activeFilter', 'catalogSort', 'historyFilter'].forEach(id => $(id).addEventListener(id === 'catalogSearch' ? 'input' : 'change', renderCatalog));
  function openCustom() {
    if ($('workoutView').classList.contains('active')) captureWorkoutDraft();
    $('customForm').reset(); $('customError').textContent = '';
    $('customDialog').showModal(); $('customName').focus();
  }
  $('addCustomBtn').onclick = openCustom; $('quickCustomBtn').onclick = openCustom;
  $('cancelCustom').onclick = () => $('customDialog').close();
  $('customForm').onsubmit = ev => {
    ev.preventDefault();
    const name = $('customName').value.trim();
    if (!name) { $('customError').textContent = 'Enter an exercise name.'; return; }
    if (allExercises().some(e => [e.name, e.trackingName].some(n => n.toLowerCase() === name.toLowerCase()))) {
      $('customError').textContent = 'That exercise already exists. Activate it in the catalog.'; return;
    }
    const muscles = $('customMuscles').value.trim();
    const e = { id: `custom-${crypto.randomUUID()}`, name, trackingName: name, category: $('customCategory').value, muscleGroups: muscles.split(',').map(x => x.trim()).filter(Boolean), musclesWorked: muscles, custom: true };
    preferences.custom.push(e);
    preferences.settings[e.id] = { active: true, trackReps: $('customReps').checked };
    persistPreferences(); $('customDialog').close();
    if ($('workoutView').classList.contains('active')) renderWorkout($('workoutDate').value);
    else renderCatalog();
    toast('Custom exercise added to your active list.');
  };
  $('workoutNotes').addEventListener('input', captureWorkoutDraft);
  window.addEventListener('pagehide', () => { if ($('workoutView').classList.contains('active')) captureWorkoutDraft(); });
  window.addEventListener('online', () => { if (currentUser) syncPendingData(); });
  window.addEventListener('offline', updateSyncBadge);
}

// Only completed items in saved workouts count as previously performed.
function exerciseHistory() {
  const result = new Map();
  for (const w of state.workouts) for (const item of w.items || []) {
    if (item.completed && w.date > (result.get(item.exercise) || '')) result.set(item.exercise, w.date);
  }
  return result;
}


const EXERCISES = [
  "Seated Wide Lat Pulldown",
  "Bench Press",
  "Trunk Rotation",
  "Standing Lateral Shoulder Raise",
  "Standing Biceps Curl",
  "Triceps Pushdown",
  "Leg Extension",
  "Standing Leg Curl",
  "Low Back Extension",
  "Seated Resisted Abdominal Crunch"
];

const STORAGE_KEY = "bowflex-progress-v1";
const config = window.BOWFLEX_CONFIG || {};
let supabaseClient = null;
let dbMode = "local";
let currentUser = null;
let state = { workouts: [] };
let cloudSettingsAvailable = false;
let cloudSaveFailed = false;
let syncInProgress = false;
let authMode = "login";
let passwordRecoveryMode = false;
let calendarCursor = new Date();

const $ = (id) => document.getElementById(id);

function localDateISO(date = new Date()) {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
}
function prettyDate(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short", month: "short", day: "numeric", year: "numeric"
  });
}
function shortDate(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
function startOfWeek(date) {
  const d = new Date(date);
  d.setHours(12,0,0,0);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

async function initDataLayer() {
  loadLocal();

  if (!config.supabaseUrl || !config.supabaseAnonKey || !window.supabase) {
    updateSyncBadge();
    return;
  }

  try {
    supabaseClient = window.supabase.createClient(
      config.supabaseUrl,
      config.supabaseAnonKey,
      { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
    );

    // Check whether a Supabase session already exists
    const { data, error } = await supabaseClient.auth.getSession();

    if (error) {
      console.error("Session check failed:", error);
    }

    if (data?.session?.user) {
      currentUser = data.session.user;
      loadLocal();
      loadPreferences();
      dbMode = "supabase";

      // Show Cloud immediately
      updateSyncBadge();

      // Then try to load cloud data
      try {
        await loadFromSupabase();
        await syncPendingData({ reload: false });
      } catch (cloudError) {
        console.error("Initial cloud load failed:", cloudError);
        toast("Signed in, but cloud data could not load.");
      }
    } else {
      currentUser = null;
      dbMode = "local";
      updateSyncBadge();
    }

    // Watch for login/logout changes
    supabaseClient.auth.onAuthStateChange((event, session) => {
      const previousUserId = currentUser?.id;
      currentUser = session?.user || null;
      if (event === "PASSWORD_RECOVERY") passwordRecoveryMode = true;
      if (previousUserId !== currentUser?.id) { loadLocal(); loadPreferences(); }

      if (currentUser) {
        dbMode = "supabase";

        // Immediately show Cloud
        updateSyncBadge();
        if (event === "PASSWORD_RECOVERY") setTimeout(showAuthDialog, 0);

        // Load cloud data separately
        setTimeout(async () => {
          try {
            await loadFromSupabase();
            await syncPendingData({ reload: false });
            refreshVisibleView();
          } catch (cloudError) {
            console.error("Cloud data load failed:", cloudError);
            toast("Signed in, but cloud data could not load.");
          }
        }, 0);

      } else {
        dbMode = "local";
        loadLocal();
        updateSyncBadge();
        refreshVisibleView();
      }
    });

  } catch (e) {
    console.warn("Supabase unavailable. Using local storage.", e);
    currentUser = null;
    dbMode = "local";
    updateSyncBadge();
  }
}
function loadLocal() {
  try {
    state = JSON.parse(localStorage.getItem(workoutStorageKey())) || { workouts: [] };
    if (!Array.isArray(state.workouts)) state.workouts = [];
  } catch {
    state = { workouts: [] };
  }
}

function saveLocal() {
  localStorage.setItem(workoutStorageKey(), JSON.stringify(state));
}

async function loadFromSupabase() {
  const user = currentUser;

  if (!user) {
    loadLocal();
    return;
  }

  const { data, error } = await supabaseClient
    .from("workouts")
    .select("id, workout_date, notes, duration_seconds, workout_items(*)")
    .eq("user_id", user.id)
    .order("workout_date", { ascending: true });

  if (error) {
    console.error("Cloud load failed:", error);
    throw error;
  }

  if (currentUser?.id !== user.id) return;
  const cloudDates = new Set((data || []).map(w => w.workout_date));
  const localPending = state.workouts.filter(w => w.pendingSync || !cloudDates.has(w.date)).map(w => ({...w, pendingSync:true}));
  state.workouts = (data || []).map(w => ({
    id: w.id,
    date: w.workout_date,
    notes: w.notes || "",
    duration_seconds: w.duration_seconds ?? null,
    items: (w.workout_items || []).map(i => ({
      exercise: i.exercise_name,
      weight: Number(i.weight || 0),
      completed: !!i.completed,
      reps: i.reps == null ? null : Number(i.reps)
    }))
  }));

  for (const pending of localPending) {
    state.workouts = state.workouts.filter(w => w.date !== pending.date);
    state.workouts.push(pending);
  }
  state.workouts.sort((a,b) => a.date.localeCompare(b.date));
  saveLocal();
  await loadPreferencesFromCloud();
  updateSyncNotice();
}

async function persistWorkout(workout) {
  workout.pendingSync = dbMode === "supabase";
  const existingIndex = state.workouts.findIndex(w => w.date === workout.date);
  if (existingIndex >= 0) state.workouts[existingIndex] = workout;
  else state.workouts.push(workout);
  state.workouts.sort((a,b) => a.date.localeCompare(b.date));
  saveLocal();
  if (dbMode === "supabase" && supabaseClient) {
    const owner = currentUser?.id;
    try {
      const { data, error } = await supabaseClient.rpc("save_bowflex_timed_workout", {
        p_date: workout.date, p_notes: workout.notes || "",
        p_duration_seconds: workout.duration_seconds ?? null,
        p_items: workout.items.map(i => ({ exercise_name: i.exercise, weight: Number(i.weight || 0), completed: !!i.completed, reps: i.reps ?? null }))
      });
      if (error) throw error;
      if (currentUser?.id !== owner) return false;
      workout.id = data;
      workout.pendingSync = false;
      cloudSaveFailed = false;
      saveLocal();
    } catch (e) {
      console.error("Cloud save failed", e);
      cloudSaveFailed = true;
      updateSyncNotice();
      updateSyncBadge();
      return false;
    }
  }
  updateSyncNotice();
  updateSyncBadge();
  return true;
}

function updateSyncBadge() {
  const pending = state.workouts.filter(w => w.pendingSync).length;
  const needsSync = pending || preferences?.dirty || cloudSaveFailed;
  if (currentUser) {
    if (!navigator.onLine) $("syncBadge").textContent = "Offline";
    else if (syncInProgress) $("syncBadge").textContent = "Syncing…";
    else if (needsSync) $("syncBadge").textContent = `Sync ${pending ? `(${pending})` : '!'}`;
    else $("syncBadge").textContent = "☁ Cloud";
    $("syncBadge").title = `${currentUser.email || "Signed in"} · ${needsSync ? 'Changes waiting to sync' : 'Cloud sync active'}`;
  } else {
    $("syncBadge").textContent = "Local";
    $("syncBadge").title = "Tap to sign in and enable cloud sync";
  }
  updateAccountPanel();
}

async function showAuthDialog() {
  if (!supabaseClient) {
    toast("Supabase is not configured.");
    return;
  }

  updateAccountPanel();
  $("authError").textContent = "";
  $("accountMessage").textContent = "";
  $("authDialog").showModal();
  if (!currentUser) $("authEmail").focus();
}
function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll('[data-auth-mode]').forEach(button => button.setAttribute('aria-selected', button.dataset.authMode === mode ? 'true' : 'false'));
  const recovery = mode === 'recovery';
  $("authPasswordLabel").classList.toggle("hidden", recovery);
  $("authPassword").required = !recovery;
  $("authPassword").autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $("authTitle").textContent = recovery ? 'Reset your password' : mode === 'signup' ? 'Create your account' : 'Welcome back';
  $("authSubmit").textContent = recovery ? 'Send recovery email' : mode === 'signup' ? 'Create account' : 'Sign in';
  $("authHelp").textContent = recovery ? 'We’ll email you a secure link to choose a new password.' : mode === 'signup' ? 'Create a private account to sync your workouts across devices.' : 'Sign in to sync workouts and routines across devices.';
  $("authError").textContent = '';
}
function updateAccountPanel() {
  if (!$('signedOutAuth')) return;
  $('signedOutAuth').classList.toggle('hidden', !!currentUser);
  $('signedInAccount').classList.toggle('hidden', !currentUser);
  if (!currentUser) return;
  $('authTitle').textContent = passwordRecoveryMode ? 'Choose a new password' : 'Account settings';
  $('accountEmail').textContent = currentUser.email || 'Cloud account';
  const pending = state.workouts.filter(w => w.pendingSync).length;
  $('accountSyncStatus').textContent = !navigator.onLine ? `Offline · ${pending} workout${pending === 1 ? '' : 's'} waiting` : syncInProgress ? 'Syncing changes…' : pending || preferences.dirty || cloudSaveFailed ? `${pending} workout${pending === 1 ? '' : 's'} and settings are waiting to sync` : 'Everything is synced to the cloud';
}
async function syncPendingData({ reload = true } = {}) {
  if (!currentUser || !supabaseClient || !navigator.onLine || syncInProgress) return false;
  syncInProgress = true; updateSyncBadge();
  try {
    for (const workout of [...state.workouts.filter(w => w.pendingSync)]) {
      if (!await persistWorkout(workout)) throw new Error('A workout could not be synced');
    }
    if (preferences.dirty) { persistPreferences(); await preferenceSaveQueue; }
    if (reload) await loadFromSupabase();
    cloudSaveFailed = false;
    return true;
  } catch (error) {
    cloudSaveFailed = true;
    console.error('Sync retry failed', error);
    return false;
  } finally {
    syncInProgress = false; updateSyncNotice(); updateSyncBadge();
  }
}
function exportWorkoutHistory() {
  const cells = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const rows = [['Date','Exercise','Weight (lb)','Reps','Completed','Notes']];
  for (const workout of state.workouts) for (const item of workout.items || []) rows.push([workout.date, item.exercise, item.weight, item.reps ?? '', item.completed ? 'Yes' : 'No', workout.notes || '']);
  const csv = rows.map(row => row.map(cells).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = `bowflex-workouts-${localDateISO()}.csv`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
function setupAuthUI() {
  document.querySelectorAll('[data-auth-mode]').forEach(button => button.onclick = () => setAuthMode(button.dataset.authMode));
  $('closeAuthDialog').onclick = () => $('authDialog').close();
  $('authForm').onsubmit = async event => {
    event.preventDefault();
    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;
    $('authSubmit').disabled = true; $('authError').textContent = '';
    try {
      if (authMode === 'recovery') {
        const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}${location.pathname}` });
        if (error) throw error;
        $('authError').textContent = 'Recovery email sent. Open its link on this device.';
      } else if (authMode === 'signup') {
        const { error } = await supabaseClient.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}${location.pathname}` } });
        if (error) throw error;
        $('authError').textContent = 'Account created. Check your email if confirmation is required.';
      } else {
        const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) throw error;
        $('authDialog').close(); toast('Cloud sync active.');
      }
    } catch (error) { $('authError').textContent = error.message || 'Unable to complete that request.'; }
    finally { $('authSubmit').disabled = false; }
  };
  $('passwordForm').onsubmit = async event => {
    event.preventDefault(); $('accountMessage').textContent = '';
    const { error } = await supabaseClient.auth.updateUser({ password: $('newPassword').value });
    $('accountMessage').textContent = error ? error.message : 'Password updated successfully.';
    if (!error) { $('passwordForm').reset(); passwordRecoveryMode = false; updateAccountPanel(); }
  };
  $('manualSyncBtn').onclick = async () => { $('accountMessage').textContent = await syncPendingData() ? 'Sync complete.' : 'Sync could not finish. Your local changes are safe.'; };
  $('exportHistoryBtn').onclick = exportWorkoutHistory;
  $('signOutBtn').onclick = async () => { await supabaseClient.auth.signOut(); $('authDialog').close(); toast('Signed out. Local tracking remains available.'); };
  setAuthMode('login');
}
function showView(id) {
  if ($("workoutView").classList.contains("active")) captureWorkoutDraft();
  if (id === "workoutView") renderWorkout($("workoutDate").value || localDateISO());
  document.querySelectorAll(".app-tabs [data-go]").forEach(b => {
    if (b.dataset.go === id) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  $(id).classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (id === "homeView") renderHome();
  if (id === "trendsView") renderTrends();
  if (id === "catalogView") renderCatalog();
  if (id === "plansView") renderPlans();
}

function latestWeightFor(exercise, beforeDate = "9999-12-31") {
  const matches = [];
  for (const w of state.workouts) {
    if (w.date > beforeDate) continue;
    const item = w.items?.find(i => i.exercise === exercise && i.completed);
    if (item) matches.push({ date: w.date, weight: Number(item.weight || 0) });
  }
  matches.sort((a,b) => a.date.localeCompare(b.date));
  return matches.at(-1) || null;
}

function timerKey(date) { return `bowflex-timer:${userScope()}:${date}`; }
function readTimer(date) {
  try { return JSON.parse(localStorage.getItem(timerKey(date))); } catch { return null; }
}
function timerSeconds(date) {
  const timer = readTimer(date);
  const saved = readDraft(date) || state.workouts.find(w => w.date === date);
  if (!timer) return saved?.duration_seconds ?? null;
  return timer.seconds + (timer.startedAt ? Math.max(0, Math.floor((Date.now() - timer.startedAt) / 1000)) : 0);
}
function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const minutes = Math.floor(total / 60);
  return `${String(minutes).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
function renderTimer() {
  const date = $("workoutDate").value;
  const running = !!readTimer(date)?.startedAt;
  $("exerciseTimer").textContent = formatDuration(timerSeconds(date));
  $("startTimerBtn").disabled = running;
  $("stopTimerBtn").disabled = !running;
}
function startExerciseTimer() {
  const date = $("workoutDate").value;
  if (!date || readTimer(date)?.startedAt) return;
  localStorage.setItem(timerKey(date), JSON.stringify({ seconds: timerSeconds(date) || 0, startedAt: Date.now() }));
  renderTimer();
}
function stopExerciseTimer() {
  const date = $("workoutDate").value;
  if (!readTimer(date)?.startedAt) return;
  localStorage.setItem(timerKey(date), JSON.stringify({ seconds: timerSeconds(date), startedAt: null }));
  captureWorkoutDraft();
  renderTimer();
}
function renderTimeChart() {
  const range = $("timeRange").value;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - Number(range) + 1);
  const workouts = state.workouts.filter(w => w.duration_seconds != null && (range === 'all' || w.date >= localDateISO(cutoff))).sort((a,b) => a.date.localeCompare(b.date));
  const total = workouts.reduce((sum, w) => sum + Number(w.duration_seconds), 0);
  $("timeSummary").textContent = workouts.length ? `${formatDuration(total)} total · ${formatDuration(total / workouts.length)} average · ${workouts.length} timed workouts (minutes:seconds)` : 'Save a workout with the timer to see your exercise time here.';
  drawLineChart($("timeChart"), workouts.map(w => ({ label: shortDate(w.date), value: w.duration_seconds / 60 })));
}
function renderWorkout(date = localDateISO()) {
  renderRoutineControls();
  $("workoutDate").value = date;
  renderTimer();
  const draft = readDraft(date);
  const existing = draft || state.workouts.find(w => w.date === date);
  $("workoutNotes").value = existing?.notes || "";
  const container = $("exerciseList");
  container.innerHTML = "";
  const exercises = allExercises().filter(e => exerciseSetting(e).active);
  $("activeSummary").textContent = `${exercises.length} active exercises · Changes are kept as a draft until you save.`;
  if (!exercises.length) container.innerHTML = '<div class="panel">No active exercises. Choose exercises in the catalog or add a custom exercise.</div>';
  exercises.forEach(e => {
    const name = e.trackingName;
    const existingItem = existing?.items?.find(i => i.exercise === name);
    const last = latestWeightFor(name, date);
    const weight = existingItem?.weight ?? last?.weight ?? 0;
    const completed = !!existingItem?.completed;
    const trackReps = exerciseSetting(e).trackReps;
    const card = document.createElement("div");
    card.className = `exercise-card ${completed ? "completed" : ""}`;
    card.dataset.exercise = name;
    card.innerHTML = `
      <div class="exercise-top">
        <div><div class="exercise-name">${escapeHtml(e.name)}</div>
        <div class="last-used">${last ? `Last: ${last.weight} lb on ${shortDate(last.date)}` : "No prior weight recorded"}</div></div>
        <label class="done-label"><input class="done-check" type="checkbox" ${completed ? "checked" : ""}>Done</label>
      </div>
      <div class="weight-row">
        <label>Weight today<div class="weight-input-wrap"><input aria-label="Weight for ${escapeHtml(e.name)}" class="weight-input" type="number" min="0" max="999999" step="0.5" value="${Number(weight)}"><span class="weight-unit">lb</span></div></label>
        <div class="stepper"><button class="minus" aria-label="Decrease weight by five pounds" type="button">−</button><button class="plus" aria-label="Increase weight by five pounds" type="button">+</button></div>
      </div>
      <label class="toggle-label"><input class="reps-toggle" type="checkbox" ${trackReps ? "checked" : ""}>Track repetitions</label>
      <label class="reps-field ${trackReps ? "" : "hidden"}">Reps today<input class="reps-input" type="number" min="0" max="1000000" step="1" inputmode="numeric" value="${existingItem?.reps == null ? "" : Number(existingItem.reps)}" placeholder="Optional"></label>
      ${instructionsMarkup(e)}
      <div class="exercise-footer"><label class="today-active-toggle"><input class="today-active-check" type="checkbox" checked aria-label="Active: ${escapeHtml(e.name)}">Active</label></div>
    `;
    card.querySelector(".today-active-check").addEventListener("change", ev => {
      captureWorkoutDraft();
      setExerciseSetting(e.id, { active: ev.target.checked });
      renderWorkout(date);
      toast(`${e.name} removed from active exercises. Re-enable it in Exercises.`);
      const nextControl = container.querySelector('.today-active-check') || document.querySelector('#workoutView [data-go="catalogView"]');
      nextControl?.focus({ preventScroll: true });
    });
    card.querySelector(".done-check").addEventListener("change", ev => card.classList.toggle("completed", ev.target.checked));
    card.querySelector(".reps-toggle").addEventListener("change", ev => {
      setExerciseSetting(e.id, { trackReps: ev.target.checked });
      card.querySelector(".reps-field").classList.toggle("hidden", !ev.target.checked);
      captureWorkoutDraft();
    });
    for (const [button, step] of [[".minus", -5], [".plus", 5]]) {
      card.querySelector(button).addEventListener("click", () => {
        const input = card.querySelector(".weight-input");
        input.value = Math.max(0, Math.min(999999, Number(input.value || 0) + step));
        captureWorkoutDraft();
      });
    }
    card.addEventListener("input", captureWorkoutDraft);
    container.appendChild(card);
  });
}

async function saveWorkout() {
  const date = $("workoutDate").value;
  if (!date) return toast("Choose a workout date.");
  for (const input of document.querySelectorAll("#exerciseList input[type=number]")) {
    if (!input.closest(".hidden") && !input.reportValidity()) return;
  }
  stopExerciseTimer();
  const workout = captureWorkoutDraft();
  const completed = workout.items.filter(i => i.completed).length;
  if (!completed) return toast("Check at least one completed exercise.");
  $("saveWorkoutBtn").disabled = true;
  try {
    const synced = await persistWorkout(workout);
    deleteDraft(date);
    toast(synced ? `Workout saved — ${completed} exercise${completed === 1 ? "" : "s"}.` : "Workout saved on this device. Cloud sync needs attention.");
    showView("homeView");
    deleteDraft(date);
  } catch (e) {
    toast("Unable to save on this device. Keep this page open and try again.");
    console.error(e);
  } finally { $("saveWorkoutBtn").disabled = false; }
}

function lastCompletedWorkout() {
  return state.workouts
    .filter(w => w.items?.some(i => i.completed))
    .sort((a, b) => a.date.localeCompare(b.date)).at(-1);
}

function repeatLastGroup() {
  const last = lastCompletedWorkout();
  if (!last) return;
  const completed = new Set(last.items.filter(item => item.completed).map(item => item.exercise));
  for (const exercise of allExercises()) {
    preferences.settings[exercise.id] = {
      ...exerciseSetting(exercise),
      active: completed.has(exercise.trackingName)
    };
  }
  persistPreferences();
  $("workoutDate").value = localDateISO();
  showView("workoutView");
}

function renderHome() {
  const completedWorkouts = state.workouts
    .filter(w => w.items?.some(i => i.completed))
    .sort((a,b) => a.date.localeCompare(b.date));
  const last = completedWorkouts.at(-1);
  $("repeatLastGroupBtn").disabled = !last;
  $("repeatLastGroupBtn").title = last ? "" : "Save a completed workout to repeat it here.";

  $("lastWorkoutDate").textContent = last ? prettyDate(last.date) : "No workouts yet";
  $("lastWorkoutSummary").textContent = last
    ? `${last.items.filter(i => i.completed).length} of ${last.items.length} exercises completed`
    : "Start your first session.";

  const today = new Date(`${localDateISO()}T12:00:00`);
  const weekStart = startOfWeek(today);
  const thirtyDaysAgo = new Date(today);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);

  $("weekCount").textContent = completedWorkouts.filter(w => new Date(`${w.date}T12:00:00`) >= weekStart).length;
  $("monthCount").textContent = completedWorkouts.filter(w => new Date(`${w.date}T12:00:00`) >= thirtyDaysAgo).length;
  $("streakCount").textContent = calculateWeeklyStreak(completedWorkouts);
}

function calculateWeeklyStreak(workouts) {
  if (!workouts.length) return 0;
  const weekKeys = new Set(workouts.map(w => {
    const s = startOfWeek(new Date(`${w.date}T12:00:00`));
    return localDateISO(s);
  }));
  let cursor = startOfWeek(new Date());
  let streak = 0;
  while (weekKeys.has(localDateISO(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 7);
  }
  if (streak === 0) {
    cursor = startOfWeek(new Date());
    cursor.setDate(cursor.getDate() - 7);
    while (weekKeys.has(localDateISO(cursor))) {
      streak++;
      cursor.setDate(cursor.getDate() - 7);
    }
  }
  return streak;
}

function renderTrends() {
  renderCalendar();
  populateTrendGroupSelect();
  populateExerciseSelect();
  renderWeeklyChart();
  renderWeightChart();
  renderTimeChart();
}

function renderCalendar() {
  const year = calendarCursor.getFullYear();
  const month = calendarCursor.getMonth();
  $("calendarTitle").textContent = calendarCursor.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  const grid = $("calendarGrid");
  grid.innerHTML = "";
  const first = new Date(year, month, 1);
  const last = new Date(year, month + 1, 0);
  const workoutDates = new Set(state.workouts.filter(w => w.items?.some(i => i.completed)).map(w => w.date));

  for (let i = 0; i < first.getDay(); i++) {
    const blank = document.createElement("div");
    blank.className = "day blank";
    grid.appendChild(blank);
  }

  for (let day = 1; day <= last.getDate(); day++) {
    const d = new Date(year, month, day, 12);
    const iso = localDateISO(d);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "day";
    btn.textContent = day;
    if (workoutDates.has(iso)) btn.classList.add("workout-day");
    if (iso === localDateISO()) btn.classList.add("today");
    btn.addEventListener("click", () => showDayDetail(iso));
    grid.appendChild(btn);
  }
}

function showDayDetail(iso) {
  const panel = $("dayDetail");
  const workout = state.workouts.find(w => w.date === iso);
  if (!workout) {
    panel.classList.add("hidden");
    return;
  }
  const done = workout.items.filter(i => i.completed);
  panel.innerHTML = `
    <div class="day-detail-title">${prettyDate(iso)}</div>
    ${done.map(i => `<div class="day-detail-item"><span>${escapeHtml(i.exercise)}</span><strong>${i.weight} lb${i.reps == null ? "" : ` · ${i.reps} reps`}</strong></div>`).join("")}
    ${workout.notes ? `<p class="muted" style="margin-top:12px">${escapeHtml(workout.notes)}</p>` : ""}
  `;
  panel.classList.remove("hidden");
  panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function populateTrendGroupSelect() {
  const select = $("trendGroupSelect");
  const prior = select.value || 'all';
  select.innerHTML = '<option value="all">All Exercises</option>' + savedRoutines().slice().sort((a,b) => a.name.localeCompare(b.name)).map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join('');
  select.value = savedRoutines().some(r => r.id === prior) ? prior : 'all';
}

function populateExerciseSelect() {
  const select = $("exerciseSelect");
  const prior = select.value;
  const groupId = $("trendGroupSelect").value || 'all';
  const routine = savedRoutines().find(r => r.id === groupId);
  const source = groupId === 'all' ? allExercises() : routineExercises(routine);
  const names = [...new Set(source.map(e => e.trackingName))].sort((a,b) => displayName(a).localeCompare(displayName(b)));
  select.innerHTML = names.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(displayName(e))}</option>`).join("");
  if (names.includes(prior)) select.value = prior;
  if (!names.length) select.innerHTML = '<option value="">No exercises in this routine</option>';
}

function weeklyBuckets(count = 8) {
  const result = [];
  const current = startOfWeek(new Date());
  for (let i = count - 1; i >= 0; i--) {
    const start = new Date(current);
    start.setDate(start.getDate() - i * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    const value = state.workouts.filter(w => {
      if (!w.items?.some(i => i.completed)) return false;
      const d = new Date(`${w.date}T12:00:00`);
      return d >= start && d <= end;
    }).length;
    result.push({ label: shortDate(localDateISO(start)), value });
  }
  return result;
}

function renderWeeklyChart() {
  drawBarChart($("weeklyChart"), weeklyBuckets());
}

function weightSeries(exercise, metric = "weight") {
  const range = $("trendRange")?.value || 'all';
  const cutoff = range === 'all' ? null : (() => { const d = new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate() - Number(range) + 1); return localDateISO(d); })();
  return state.workouts
    .map(w => {
      if (cutoff && w.date < cutoff) return null;
      const item = w.items?.find(i => i.exercise === exercise && i.completed);
      return item && item[metric] != null ? { date: w.date, value: Number(item[metric]) } : null;
    })
    .filter(Boolean)
    .sort((a,b) => a.date.localeCompare(b.date));
}

function renderWeightChart() {
  const exercise = $("exerciseSelect").value;
  const metric = $("trendMetric").value;
  const unit = metric === "reps" ? "reps" : "lb";
  const series = exercise ? weightSeries(exercise, metric) : [];
  const values = series.map(p => p.value);
  const current = values.at(-1);
  const start = values[0];
  const best = values.length ? Math.max(...values) : null;
  const change = values.length ? current - start : null;
  const pct = values.length && start ? (change / start) * 100 : null;

  $("metricCurrent").textContent = current != null ? `${current} ${unit}` : "—";
  $("metricStart").textContent = start != null ? `${start} ${unit}` : "—";
  $("metricBest").textContent = best != null ? `${best} ${unit}` : "—";
  $("metricChange").textContent = change != null
    ? `${change >= 0 ? "+" : ""}${change} ${unit}${pct != null ? ` (${pct >= 0 ? "+" : ""}${pct.toFixed(0)}%)` : ""}`
    : "—";

  $("chartSummary").textContent = series.length ? `${series.length} recorded workouts · ${displayName(exercise)}` : exercise ? `No ${metric === "reps" ? "repetitions" : "weight"} recorded for this exercise yet.` : 'This routine has no available exercises.';
  drawLineChart($("weightChart"), series.map(p => ({ label: shortDate(p.date), value: p.value })));
}

function setupCanvas(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  // CSS dimensions must never be derived from the already-scaled bitmap.
  const cssHeight = Number(canvas.dataset.height) || 220;
  const cssWidth = Math.max(1, rect.width);
  canvas.style.height = `${cssHeight}px`;
  canvas.width = Math.round(cssWidth * ratio);
  canvas.height = Math.round(cssHeight * ratio);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, w: cssWidth, h: cssHeight };
}

function drawBarChart(canvas, data) {
  const { ctx, w, h } = setupCanvas(canvas);
  ctx.clearRect(0,0,w,h);
  const pad = { l: 34, r: 10, t: 12, b: 42 };
  const max = Math.max(3, ...data.map(d => d.value));
  ctx.strokeStyle = "#e5e7eb";
  ctx.fillStyle = "#6b7280";
  ctx.font = "11px system-ui";

  for (let y = 0; y <= max; y++) {
    const py = pad.t + (h - pad.t - pad.b) * (1 - y/max);
    ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(w-pad.r, py); ctx.stroke();
    ctx.fillText(String(y), 10, py + 4);
  }

  const plotW = w - pad.l - pad.r;
  const gap = 8;
  const bw = (plotW - gap * (data.length - 1)) / data.length;

  data.forEach((d, i) => {
    const bh = (h - pad.t - pad.b) * d.value / max;
    const x = pad.l + i * (bw + gap);
    const y = h - pad.b - bh;
    ctx.fillStyle = "#b91c1c";
    roundRect(ctx, x, y, bw, bh, 7, true, false);
    ctx.save();
    ctx.translate(x + bw/2, h - 10);
    ctx.rotate(-0.45);
    ctx.fillStyle = "#6b7280";
    ctx.textAlign = "right";
    ctx.fillText(d.label, 0, 0);
    ctx.restore();
  });
}

function drawLineChart(canvas, data) {
  const { ctx, w, h } = setupCanvas(canvas);
  ctx.clearRect(0,0,w,h);
  if (!data.length) {
    ctx.fillStyle = "#6b7280";
    ctx.font = "14px system-ui";
    ctx.textAlign = "center";
    ctx.fillText("No recorded data yet.", w/2, h/2);
    return;
  }

  const pad = { l: 46, r: 14, t: 18, b: 42 };
  const vals = data.map(d => d.value);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (min === max) { min = Math.max(0, min - 10); max = max + 10; }
  else { min = Math.max(0, min - 5); max += 5; }

  ctx.strokeStyle = "#e5e7eb";
  ctx.fillStyle = "#6b7280";
  ctx.font = "11px system-ui";
  ctx.textAlign = "right";

  for (let i = 0; i <= 4; i++) {
    const v = min + (max-min) * i/4;
    const y = h-pad.b - (h-pad.t-pad.b)*i/4;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w-pad.r, y); ctx.stroke();
    ctx.fillText(`${Math.round(v)}`, pad.l-8, y+4);
  }

  const xFor = i => data.length === 1 ? pad.l + (w-pad.l-pad.r)/2 : pad.l + (w-pad.l-pad.r) * i/(data.length-1);
  const yFor = v => h-pad.b - (h-pad.t-pad.b) * (v-min)/(max-min);

  ctx.strokeStyle = "#b91c1c";
  ctx.lineWidth = 3;
  ctx.beginPath();
  data.forEach((d,i) => {
    const x=xFor(i), y=yFor(d.value);
    if (i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
  });
  ctx.stroke();

  data.forEach((d,i) => {
    const x=xFor(i), y=yFor(d.value);
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#b91c1c";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x,y,5,0,Math.PI*2); ctx.fill(); ctx.stroke();
  });

  const labelIndexes = data.length <= (w < 400 ? 3 : 6) ? data.map((_,i)=>i) : [0, Math.floor((data.length-1)/2), data.length-1];
  ctx.fillStyle = "#6b7280";
  ctx.font = "11px system-ui";
  ctx.textAlign = "center";
  labelIndexes.forEach(i => ctx.fillText(data[i].label, xFor(i), h-14));
}

function roundRect(ctx, x, y, width, height, radius, fill, stroke) {
  if (height < 0) return;
  const r = Math.min(radius, width/2, height/2);
  ctx.beginPath();
  ctx.moveTo(x+r,y); ctx.arcTo(x+width,y,x+width,y+height,r);
  ctx.arcTo(x+width,y+height,x,y+height,r); ctx.arcTo(x,y+height,x,y,r);
  ctx.arcTo(x,y,x+width,y,r); ctx.closePath();
  if (fill) ctx.fill();
  if (stroke) ctx.stroke();
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2200);
}
$("syncBadge").addEventListener("click", showAuthDialog);
$("startTimerBtn").addEventListener("click", startExerciseTimer);
$("stopTimerBtn").addEventListener("click", stopExerciseTimer);
$("timeRange").addEventListener("change", renderTimeChart);
$("startWorkoutBtn").addEventListener("click", () => showView("plansView"));
$("repeatLastGroupBtn").addEventListener("click", repeatLastGroup);
$("trendsBtn").addEventListener("click", () => showView("trendsView"));
document.querySelectorAll("[data-go]").forEach(btn => btn.addEventListener("click", () => showView(btn.dataset.go)));
$("workoutDate").addEventListener("change", e => renderWorkout(e.target.value));
$("saveWorkoutBtn").addEventListener("click", saveWorkout);
$("prevMonth").addEventListener("click", () => {
  calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth()-1, 1);
  renderCalendar();
});
$("nextMonth").addEventListener("click", () => {
  calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth()+1, 1);
  renderCalendar();
});
$("exerciseSelect").addEventListener("change", renderWeightChart);
$("trendGroupSelect").addEventListener("change", () => { populateExerciseSelect(); renderWeightChart(); });
$("trendMetric").addEventListener("change", renderWeightChart);
$("trendRange").addEventListener("change", renderWeightChart);
window.addEventListener("resize", () => {
  if ($("trendsView").classList.contains("active")) {
    renderWeeklyChart();
    renderWeightChart();
    renderTimeChart();
  }
});

(async function init() {
  setInterval(() => { if ($("workoutView").classList.contains("active")) renderTimer(); }, 1000);
  $("workoutDate").value = localDateISO();
  await initDataLayer();
  loadPreferences();
  setupCatalog();
  setupRoutines();
  setupAuthUI();
  renderHome();
  populateExerciseSelect();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(console.warn);
  }
})();

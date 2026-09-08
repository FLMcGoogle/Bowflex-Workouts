// Sample schedules; choosing a session changes preferences, never workout history.
const PLAN_SESSIONS = {
  foundation: { name: 'Full body', exercises: ['squat','bench-press','seated-lat-rows','standing-hip-extension-knee-extended','seated-resisted-abdominal-crunch','standing-biceps-curl'] },
  fullA: { name: 'Full body A · Row focus', exercises: ['squat','bench-press','seated-lat-rows','standing-hip-extension-knee-extended','seated-resisted-abdominal-crunch'] },
  fullB: { name: 'Full body B · Pulldown focus', exercises: ['squat','bench-press','narrow-pulldowns-with-hand-grips','standing-hip-extension-knee-extended','standing-biceps-curl'] },
  upper: { name: 'Upper body', exercises: ['bench-press','seated-lat-rows','narrow-pulldowns-with-hand-grips','standing-biceps-curl'] },
  lower: { name: 'Lower body + core', exercises: ['squat','standing-hip-extension-knee-extended','leg-kickback','calf-raise','seated-resisted-abdominal-crunch'] }
};
const SAMPLE_PLANS = [
  { name:'Foundation', label:'Recommended starting point', schedule:'Monday + Thursday · about 25–35 minutes', description:'Two nonconsecutive full-body sessions. A manageable place to rebuild the habit and learn your current strength. Start with one set; use two once recovery is comfortable.', sessions:['foundation'] },
  { name:'Steady builder', label:'3 days per week', schedule:'Monday / Wednesday / Friday · about 25–35 minutes', description:'Alternate A / B / A this week, then B / A / B next week. Start this once two days feel comfortable. Aim for two working sets, reducing to one if recovery suffers.', sessions:['fullA','fullB'] },
  { name:'Short-session split', label:'4 days per week · later option', schedule:'Upper: Mon + Thu · Lower: Tue + Fri · about 20–30 minutes', description:'Shorter sessions with each region trained twice weekly. Best once you tolerate consistent training. Use two working sets; four days is a scheduling option, not a requirement for better results.', sessions:['upper','lower'] }
];
function renderPlans() {
  const list = $('planList');
  list.innerHTML = SAMPLE_PLANS.map((p,i) => `<article class="plan-card ${i===0?'recommended':''}"><span class="plan-badge">${p.label}</span><h3>${p.name}</h3><p><strong>${p.schedule}</strong></p><p>${p.description}</p>${p.sessions.map(key=>{
    const session=PLAN_SESSIONS[key];
    return `<div class="plan-session"><h4>${session.name}</h4><ul>${session.exercises.map(id=>`<li>${escapeHtml(CATALOG.find(e=>e.id==='bfx-'+id).name)}</li>`).join('')}</ul><button type="button" class="primary outline-btn" data-session="${key}">Use ${session.name.split(' · ')[0]} today</button></div>`;
  }).join('')}</article>`).join('');
  list.querySelectorAll('[data-session]').forEach(button=>button.addEventListener('click',()=>activatePlanSession(button.dataset.session)));
}
function activatePlanSession(key) {
  const session=PLAN_SESSIONS[key];
  if(!session) return false;
  const ids=new Set(session.exercises.map(id=>'bfx-'+id));
  if([...ids].some(id=>!CATALOG.some(e=>e.id===id))) { toast('This session is unavailable. Your active list was not changed.'); return false; }
  if($('workoutView').classList.contains('active')) captureWorkoutDraft();
  const updated={...preferences.settings};
  for(const e of allExercises()) updated[e.id]={...exerciseSetting(e),active:ids.has(e.id)};
  preferences.settings=updated;
  persistPreferences();
  $('workoutDate').value=localDateISO();
  showView('workoutView');
  toast(`${session.name} loaded. Your previous active list was replaced.`);
  return true;
}
document.getElementById('useCurrentRoutine').addEventListener('click',()=>{
  $('workoutDate').value=localDateISO();
  showView('workoutView');
});

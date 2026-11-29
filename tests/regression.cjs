// Dependency-free data and canvas regression checks. Run: node tests/regression.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const elements = new Map();
function element(id) {
  if (!elements.has(id)) elements.set(id, {
    value:'', textContent:'', innerHTML:'', dataset:{}, style:{},
    addEventListener(){}, setAttribute(){}, removeAttribute(){},
    classList:{contains:()=>false,add(){},remove(){},toggle(){}},
    replaceChildren(){}, append(){}, appendChild(){},
  });
  return elements.get(id);
}
const storage = new Map();
let cards = [];
const context = vm.createContext({
  console:{log:console.log,warn(){},error(){}}, URL, Date, Set, Map, JSON, Math, Number, String, Array, Object, Promise,
  crypto:require('node:crypto').webcrypto,
  localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
  document:{getElementById:element,querySelectorAll:q=>q==='#exerciseList .exercise-card'?cards:[],createElement:()=>element('created')},
  navigator:{}, setTimeout(){},clearTimeout(){},
  window:{devicePixelRatio:3,addEventListener(){},scrollTo(){}},
});
for (const file of ['catalog.js','catalog-ui.js','plans.js','app.js']) {
  let source=fs.readFileSync(path.join(root,file),'utf8');
  if(file==='app.js') source=source.slice(0,source.indexOf('(async function init()'));
  vm.runInContext(source,context,{filename:file});
}
const run = source => vm.runInContext(source,context);
const plain = value => JSON.parse(JSON.stringify(value));
(async()=>{
  assert.equal(run('CATALOG.length'),79);
  assert.equal(run('new Set(CATALOG.map(e=>e.id)).size'),79);
  assert.equal(run('allExercises().filter(e=>exerciseSetting(e).active).length'),10);
  const catalog=plain(run('CATALOG'));
  for(const e of catalog) for(const file of Object.values(e.images)) assert.ok(fs.existsSync(path.join(root,file)),file);
  run(`state.workouts=[{date:'2026-09-01',items:[{exercise:'Seated Wide Lat Pulldown',weight:50,reps:12,completed:true},{exercise:'Bench Press',weight:40,completed:true}]}]`);
  assert.equal(run(`latestWeightFor('Seated Wide Lat Pulldown').weight`),50);
  assert.equal(run(`weightSeries('Seated Wide Lat Pulldown','reps')[0].value`),12);
  assert.equal(run(`weightSeries('Bench Press','reps').length`),0);
  run(`setExerciseSetting(CATALOG.find(e=>e.trackingName==='Seated Wide Lat Pulldown').id,{active:false,trackReps:false})`);
  assert.equal(run(`weightSeries('Seated Wide Lat Pulldown').length`),1,'Deactivation retains history');
  element('trendGroupSelect').value='all';
  run('populateExerciseSelect()');
  assert.ok(element('exerciseSelect').innerHTML.includes('Seated Wide Lat Pulldown'),'Historical inactive exercise remains selectable');
  assert.ok(element('exerciseSelect').innerHTML.includes('Bench Press'),'All Exercises includes the complete inventory, not only active exercises');
  element('workoutDate').value='2026-09-01'; element('workoutNotes').value='Updated';
  cards=[{dataset:{exercise:'Bench Press'},querySelector:s=>({'.weight-input':{value:'45'},'.done-check':{checked:true},'.reps-input':{value:'10'},'.reps-toggle':{checked:true}}[s])}];
  let draft=plain(run('captureWorkoutDraft()'));
  assert.equal(draft.items.length,2,'Saving active-only form retains inactive historical entries');
  assert.equal(draft.items.find(i=>i.exercise==='Seated Wide Lat Pulldown').reps,12);
  assert.equal(draft.items.find(i=>i.exercise==='Bench Press').reps,10);
  cards=[{dataset:{exercise:'Bench Press'},querySelector:s=>({'.weight-input':{value:'45'},'.done-check':{checked:true},'.reps-input':{value:'10'},'.reps-toggle':{checked:false}}[s])}];
  draft=plain(run('captureWorkoutDraft()'));
  assert.equal(draft.items.find(i=>i.exercise==='Bench Press').reps,10,'Turning rep tracking off preserves prior reps');
  run(`preferences.custom.push({id:'custom-test',name:'Dumbbell row',trackingName:'Dumbbell row',category:'Back',muscleGroups:['Back'],custom:true});setExerciseSetting('custom-test',{active:true,trackReps:true})`);
  assert.equal(run(`allExercises().filter(e=>e.id==='custom-test'&&exerciseSetting(e).active).length`),1);
  run('loadPreferences()');
  assert.equal(run(`preferences.custom.length`),1,'Custom exercise survives reload');
  run(`preferences.routines=[{id:'routine-test',name:'Pull day',exercises:[{id:'custom-test',trackingName:'Dumbbell row'},{id:'bfx-bench-press',trackingName:'Bench Press'}]}]`);
  element('trendGroupSelect').value='routine-test';
  run('populateExerciseSelect()');
  assert.ok(element('exerciseSelect').innerHTML.includes('Dumbbell row'),'Saved-group trends include custom exercises');
  assert.ok(element('exerciseSelect').innerHTML.includes('Bench Press'),'Saved-group trends include inventory exercises');
  assert.ok(!element('exerciseSelect').innerHTML.includes('Squat'),'Saved-group trends exclude exercises outside the group');
  const canvas={dataset:{height:'250'},style:{},width:300,height:250,getBoundingClientRect:()=>({width:270}),getContext:()=>({setTransform(){}})};
  context.testCanvas=canvas;
  for(const ratio of [1,2,3]) {
    context.window.devicePixelRatio=ratio;
    for(let i=0;i<40;i++) {
      const dims=run('setupCanvas(testCanvas)');
      assert.equal(dims.h,250); assert.equal(dims.w,270);
      assert.equal(canvas.height,250*ratio);assert.equal(canvas.width,270*ratio);
      assert.equal(canvas.style.height,'250px');
    }
  }
  run(`state.workouts=[{date:'2026-09-01',items:[{exercise:'Bench Press',weight:40,completed:true}]}];saveLocal();currentUser={id:'user-a'};loadLocal()`);
  assert.equal(run('state.workouts.length'),1,'First account retains the legacy cache');
  run(`currentUser={id:'user-b'};loadLocal();loadPreferences()`);
  assert.equal(run('state.workouts.length'),0,'Another account does not inherit cached workouts');
  assert.equal(run('preferences.custom.length'),0,'Preferences are account scoped');
  run(`dbMode='supabase';cloudSettingsAvailable=true;supabaseClient={rpc:async()=>({error:new Error('offline')})}`);
  assert.equal(await run(`persistWorkout({date:'2026-09-08',notes:'',items:[{exercise:'Bench Press',weight:55,reps:8,completed:true}]})`),false);
  assert.equal(run('state.workouts[0].pendingSync'),true);
  run('loadLocal()');
  assert.equal(run('state.workouts[0].items[0].reps'),8,'Failed cloud save keeps reps locally');
  // A cloud read must not overwrite a pending local edit.
  run(`supabaseClient={from:table=>table==='workouts'?{select(){return this},eq(){return this},order:async()=>({data:[{id:'old',workout_date:'2026-09-08',notes:'',workout_items:[{exercise_name:'Bench Press',weight:20,completed:true}]}]})}:{select(){return this},eq(){return this},maybeSingle:async()=>({error:new Error('migration required')})}}`);
  await run('loadFromSupabase()');
  assert.equal(run('state.workouts[0].items[0].weight'),55);
  assert.equal(run('state.workouts[0].items[0].reps'),8);
  run(`supabaseClient={rpc:async()=>({data:'saved-id',error:null})}`);
  assert.equal(await run('persistWorkout(state.workouts[0])'),true);
  assert.equal(run('state.workouts[0].pendingSync'),false);
  assert.equal(run('state.workouts[0].id'),'saved-id');
  // Session selection replaces, rather than appends to, active preferences.
  run(`currentUser=null;supabaseClient=null;showView=()=>{};preferences={settings:{},custom:[{id:'custom-extra',name:'Extra',trackingName:'Extra',category:'Custom',muscleGroups:[],custom:true}]};preferences.settings['custom-extra']={active:true,trackReps:true}`);
  const historyBefore=JSON.stringify(plain(run('state.workouts')));
  for(const key of Object.keys(plain(run('PLAN_SESSIONS')))) {
    assert.equal(run(`activatePlanSession('${key}')`),true);
    assert.deepEqual(plain(run('allExercises().filter(e=>exerciseSetting(e).active).map(e=>e.id).sort()')),plain(run(`PLAN_SESSIONS['${key}'].exercises.map(id=>'bfx-'+id).sort()`)));
    run('loadPreferences()');
    assert.equal(run(`exerciseSetting(allExercises().find(e=>e.id==='custom-extra')).active`),false);
    assert.equal(run(`exerciseSetting(allExercises().find(e=>e.id==='custom-extra')).trackReps`),true);
    assert.equal(JSON.stringify(plain(run('state.workouts'))),historyBefore);
  }
  run(`state.workouts=[{date:'2026-09-01',items:[{exercise:'Bench Press',completed:true},{exercise:'Squat',completed:false}]},{date:'2026-09-08',items:[{exercise:'Bench Press',completed:true}]}]`);
  assert.equal(run(`exerciseHistory().get('Bench Press')`),'2026-09-08');
  assert.equal(run(`exerciseHistory().has('Squat')`),false);
  console.log('PASS: all sample sessions replace active preferences, retain history, and preserve settings; history lookup uses completed items and latest dates.');
  console.log('PASS: catalog assets, legacy names, activation/history, custom persistence, rep preservation, drafts, account caches, cloud retry, and 120 repeated canvas resizes.');
})().catch(e=>{console.error(e);process.exitCode=1});

// Local-only regression tests using the actual TypeScript source with a mocked Supabase.
// No credentials, production network, or database writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const modules = new Map();
const calls = [];
const storage = () => {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    clear: () => values.clear(),
  };
};
global.localStorage = storage();
global.sessionStorage = storage();
global.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval };
global.BroadcastChannel = class { postMessage() {} close() {} };
const row = {
  id: 'test-att', employee_id: 'QA001', date: '2026-12-02',
  check_in: '08:00', check_out: '17:00', status: 'on_time', work_hours: 8,
  overtime_hours: 1, late_minutes: 0, early_minutes: 0, leave_code: null,
  overtime_details: { '150%': 1 }, note: 'Test',
};
const employee = {
  id: 'QA001', full_name: 'Test employee', email: 'qa@example.invalid', phone: '00001234',
  department_name: 'Test', status: 'active', position: 'Test', start_date: '2026-01-01',
  bank_account: { bank_name: 'Test bank', account_number: 'test-number', branch: 'Test' },
};
const payload = {
  success: true, employee, attendance_daily: [row],
  attendance_summary: { id: 'p', month: 12, year: 2026, standard_work_days: 22,
    actual_work_days: 1, net_salary: 99 },
  leave_balance: { year: 2026, carried_over_days: 2, allocated_days: 12, used_days: 3, remaining_days: 11 },
};
let rpcMode = 'success';
const supabase = {
  rpc: async (name, args) => {
    calls.push({ type: 'rpc', name, args });
    if (rpcMode === 'quota') return { data: null, error: { message: 'exceeded_egress_quota' } };
    if (rpcMode === 'invalid') return { data: { success: false, message: 'not found' }, error: null };
    return { data: payload, error: null };
  },
  from(table) {
    const ops = [];
    const query = {};
    for (const name of ['select','eq','gte','lte','order','range','limit','ilike','in','single','maybeSingle','is']) {
      query[name] = (...args) => { ops.push([name, ...args]); return query; };
    }
    query.then = (resolve, reject) => {
      calls.push({ type: 'read', table, ops: [...ops] });
      const select = ops.find(o => o[0] === 'select')?.[1];
      let data = [];
      if (table === 'attendance_daily') data = select === 'date' ? [{ date: row.date }] : [row];
      if (table === 'attendance_summaries' && select === 'month,year') data = [{ month: 11, year: 2026 }];
      if (table === 'employees') data = [employee];
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    };
    return query;
  },
};

// Minimal hook harness for the provider (validates identity and effect dependencies,
// not a real DOM or a substitute for browser E2E testing).
let slots = [], cursor = 0, effects = [], currentContext;
const equalDeps = (a,b) => !!a && !!b && a.length === b.length && a.every((x,i) => Object.is(x,b[i]));
const React = {
  createContext: () => ({ Provider: Symbol('provider') }),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useContext: () => currentContext,
  useState(init) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
  },
  useRef(value) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = { current: value };
    return slots[i];
  },
  useCallback(fn, deps) {
    const i = cursor++;
    if (!slots[i] || !equalDeps(slots[i].deps, deps)) slots[i] = { fn, deps };
    return slots[i].fn;
  },
  useMemo(fn, deps) {
    const i = cursor++;
    if (!slots[i] || !equalDeps(slots[i].deps, deps)) slots[i] = { value: fn(), deps };
    return slots[i].value;
  },
  useEffect(fn, deps) {
    const i = cursor++;
    if (!slots[i] || !equalDeps(slots[i].deps, deps)) {
      const prior = slots[i]?.cleanup;
      slots[i] = { deps };
      effects.push(() => { prior?.(); slots[i].cleanup = fn(); });
    }
  },
};

function load(relative) {
  const base = path.resolve(root, relative);
  const file = [base, base + '.ts', base + '.tsx', path.join(base,'index.ts')].find(p => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!file) throw Error('Cannot resolve ' + relative);
  if (file === path.join(root, 'src/lib/supabase.ts'))
    return { supabase, isSupabaseConfigured: true, checkSupabaseConnection: async () => ({ connected: true }) };
  if (modules.has(file)) return modules.get(file).exports;
  const mod = { exports: {} };
  modules.set(file, mod);
  const js = ts.transpileModule(fs.readFileSync(file,'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2020,
  }, fileName: file }).outputText;
  const req = name => name === 'react' ? React : name === 'react-router-dom' ? { Link: 'a', useLocation: () => ({ search: '' }) } : name.startsWith('.') ? load(path.relative(root,path.resolve(path.dirname(file),name))) : require(name);
  new Function('require','module','exports',js)(req,mod,mod.exports);
  return mod.exports;
}
const settle = () => new Promise(r => setImmediate(r));

async function main() {
  const { createSingleFlight } = load('src/utils/singleFlight');
  const flight = createSingleFlight();
  let n = 0;
  const a = flight('same', async () => ++n);
  const b = flight('same', async () => ++n);
  assert.strictEqual(a,b);
  assert.equal(await a,1);
  assert.equal(await flight('same',async () => ++n),2);
  await assert.rejects(flight('error',async()=>{throw Error('test');}));
  assert.equal(await flight('error',async()=>3),3);
  console.log('PASS single-flight: concurrent coalescing, no retained response, retry after error');

  const { DataProvider } = load('src/context/DataContext');
  function render(enableCloudLoad) {
    cursor = 0; effects = [];
    const element = DataProvider({ children: null, enableCloudLoad });
    effects.forEach(e => e());
    return element.props.value;
  }
  calls.length = 0;
  let ctx = render(false);
  await settle();
  assert.equal(calls.length,0);
  assert.equal(ctx.dataVersion,0);
  console.log('PASS public provider initialization: zero table reads');

  ctx = render(true);
  await settle(); await settle();
  ctx = render(true);
  assert.equal(calls.filter(x=>x.table==='attendance_daily').length,1);
  assert.equal(ctx.dataVersion,0);
  const callback = ctx.fetchAttendanceByPeriod;
  calls.length = 0;
  const [one,two] = await Promise.all([callback(12,2026),callback(12,2026)]);
  ctx = render(true);
  assert.strictEqual(ctx.fetchAttendanceByPeriod,callback);
  assert.equal(calls.filter(x=>x.table==='attendance_daily').length,1);
  assert.equal(ctx.dataVersion,0);
  assert.deepEqual(one,two);
  assert.equal(one[0].overtimeHours,1);
  assert.equal(one[0].note,'Test');
  const read = calls.find(x=>x.table==='attendance_daily');
  assert.ok(read.ops.some(o=>o[0]==='gte' && o[2]==='2026-12-01'));
  assert.ok(read.ops.some(o=>o[0]==='lte' && o[2]==='2026-12-31'));
  assert.ok(read.ops.some(o=>o[0]==='select' && o[1].includes('overtime_details') && o[1]!=='*'));
  console.log('PASS admin initial load once; stable month callback; one request for identical pending reads; no read mutation notification');

  const { lookupService, lookupSecurity } = load('src/services/lookupService');
  sessionStorage.clear(); calls.length = 0;
  const [first,second] = await Promise.all([
    lookupService.lookupEmployee(' qa001 ',12,2026),
    lookupService.lookupEmployee('QA001',12,2026),
  ]);
  assert.equal(calls.filter(x=>x.type==='rpc').length,1);
  assert.deepEqual(first,second);
  assert.equal(first.employee.id,'QA001');
  assert.equal(first.attendanceDaily[0].overtimeHours,1);
  assert.equal(first.employee.bankAccount.accountNumber,'test-number');
  assert.equal(first.payrollSummary.netSalary,99);
  assert.equal(first.leaveBalance.remainingDays,11);
  assert.equal(lookupSecurity.getFailedAttemptsCount(),0);
  console.log('PASS RPC unchanged: normalized parameters, shared pending request, attendance/payroll/bank/leave mapped');

  sessionStorage.clear(); rpcMode='quota';
  const quota = await lookupService.lookupEmployee('QA001',12,2026);
  assert.equal(quota.success,false);
  assert.equal(lookupSecurity.getFailedAttemptsCount(),0);
  sessionStorage.clear(); rpcMode='invalid';
  await Promise.all([lookupService.lookupEmployee('QA001',12,2026),lookupService.lookupEmployee('qa001',12,2026)]);
  assert.equal(lookupSecurity.getFailedAttemptsCount(),1);
  console.log('PASS quota error is not mistaken for an incorrect employee code; one failure count per RPC');

  calls.length=0;
  const periods = await lookupService.getAvailablePeriods('QA001');
  assert.deepEqual(periods,[{year:2026,month:12},{year:2026,month:11}]);
  assert.equal(calls.length,2);
  assert.ok(calls.every(c=>c.ops.some(o=>o[0]==='eq' && o[1]==='employee_id' && o[2]==='QA001')));
  assert.ok(calls.every(c=>c.ops.some(o=>o[0]==='select' && ['date','month,year'].includes(o[1]))));
  console.log('PASS suggested periods are fetched for a single employee with narrow projections');

  // Exercise page event handlers against the real service. The hook harness
  // performs manual renders; this is not DOM layout or a full React E2E test.
  currentContext = ctx;
  for (const slot of slots) slot?.cleanup?.();
  slots = []; effects = []; cursor = 0;
  sessionStorage.clear(); rpcMode='success'; calls.length=0;
  const { EmployeeLookupPage } = load('src/pages/lookup/EmployeeLookupPage');
  const renderLookup = () => {
    cursor=0; effects=[];
    const tree = EmployeeLookupPage({});
    effects.forEach(e=>e());
    return tree;
  };
  const walk = function*(node) {
    if (Array.isArray(node)) { for (const n of node) yield* walk(n); }
    else if (node && typeof node === 'object' && node.props) {
      yield node;
      yield* walk(node.props.children);
    }
  };
  const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') :
    typeof node === 'string' ? node : node?.props ? textOf(node.props.children) : '';
  const find = (tree, predicate) => [...walk(tree)].find(predicate);
  let tree = renderLookup();
  assert.equal(calls.length,0);
  const input = find(tree,n=>n.type==='input' && n.props.placeholder?.startsWith('VD: NV001'));
  assert.ok(input);
  input.props.onChange({target:{value:'QA001'}});
  tree=renderLookup();
  find(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}});
  await settle(); await settle(); tree=renderLookup();
  assert.equal(calls.filter(c=>c.type==='rpc').length,1);
  const payroll = find(tree,n=>n.type==='button' && textOf(n).includes('Check Lương'));
  assert.ok(payroll);
  payroll.props.onClick();
  await settle(); tree=renderLookup();
  assert.equal(calls.filter(c=>c.type==='rpc').length,1);
  const leave = find(tree,n=>n.type==='button' && textOf(n).includes('Tra Phép'));
  assert.ok(leave);
  leave.props.onClick();
  await settle(); tree=renderLookup();
  assert.equal(calls.filter(c=>c.type==='rpc').length,1);
  assert.ok(calls.filter(c=>c.table==='employee_leave_balances').every(c=>c.ops.some(o=>o[0]==='ilike' && o[1]==='employee_code' && o[2]==='QA001')));
  console.log('PASS lookup page handlers: initial page has no request, submit once, switching payroll/leave tabs reuses the RPC result');
  for (const slot of slots) slot?.cleanup?.();

}
main().then(()=>console.log('All Egress regression tests passed.'),e=>{console.error(e);process.exitCode=1;});

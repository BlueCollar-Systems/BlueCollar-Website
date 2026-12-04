// Report Doctor hostile-sidecar DOM-XSS regression test (Round 21 corrective
// spec section 6). Runs under plain `node tests/report_doctor_xss_test.js`
// with a minimal DOM stub — no browser, no dependencies.
//
// Contract under test:
//  1. report-doctor.js loads without throwing (a load-time throw silently
//     detaches every later event listener — the 3a7564a regression class).
//  2. A sidecar with '<img src=x onerror=alert(1)>' in EVERY displayed field
//     renders literal text: no element is created from the payload, no
//     event-handler attribute appears, and no innerHTML assignment happens
//     anywhere in the Tags rendering path.
//  3. A row without part_id gets NO tag link and NO random UUID.
//  4. A valid opaque part_id yields exactly the fixed-origin encoded
//     https://bluecollar-systems.com/p/<id> URL (text + copy button data-url).
//  5. A hostile/malformed part_id is rejected: no tag link.
//  6. Failed/cancelled/incomplete imports cannot be called healthy, and invalid
//     input cannot retain an earlier result or support summary.
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');
var assert = require('assert');

// ---------------------------------------------------------------------------
// Minimal DOM stub
// ---------------------------------------------------------------------------

var innerHTMLWrites = [];

function StubElement(tagName) {
  this.tagName = String(tagName || 'div').toUpperCase();
  this.childNodes = [];
  this.attributes = {};
  this.listeners = {};
  this.className = '';
  this._textContent = '';
  this.value = '';
  this.href = '';
  this.hidden = false;
  var classes = new Set();
  this.classList = {
    add: classes.add.bind(classes),
    remove: classes.delete.bind(classes),
    contains: classes.has.bind(classes)
  };
}

Object.defineProperty(StubElement.prototype, 'innerHTML', {
  get: function () { return ''; },
  set: function (v) {
    innerHTMLWrites.push({ tag: this.tagName, html: String(v) });
  }
});

Object.defineProperty(StubElement.prototype, 'textContent', {
  get: function () { return this._textContent; },
  set: function (v) { this._textContent = String(v); }
});

Object.defineProperty(StubElement.prototype, 'firstChild', {
  get: function () { return this.childNodes.length ? this.childNodes[0] : null; }
});

StubElement.prototype.appendChild = function (child) {
  this.childNodes.push(child);
  return child;
};

StubElement.prototype.removeChild = function (child) {
  var i = this.childNodes.indexOf(child);
  if (i >= 0) this.childNodes.splice(i, 1);
  return child;
};

StubElement.prototype.insertBefore = function (node, ref) {
  var i = ref ? this.childNodes.indexOf(ref) : -1;
  if (i >= 0) this.childNodes.splice(i, 0, node);
  else this.childNodes.unshift(node);
  return node;
};

StubElement.prototype.setAttribute = function (name, value) {
  this.attributes[String(name)] = String(value);
};

StubElement.prototype.getAttribute = function (name) {
  return Object.prototype.hasOwnProperty.call(this.attributes, name)
    ? this.attributes[name]
    : null;
};

StubElement.prototype.addEventListener = function (type, fn) {
  (this.listeners[type] = this.listeners[type] || []).push(fn);
};

StubElement.prototype.dispatch = function (type) {
  var fns = this.listeners[type] || [];
  for (var i = 0; i < fns.length; i++) fns[i].call(this);
};

StubElement.prototype.querySelectorAll = function (selector) {
  var cls = selector.charAt(0) === '.' ? selector.slice(1) : null;
  var out = [];
  (function walk(node) {
    for (var i = 0; i < node.childNodes.length; i++) {
      var child = node.childNodes[i];
      if (cls !== null && String(child.className || '').split(/\s+/).indexOf(cls) >= 0) {
        out.push(child);
      }
      walk(child);
    }
  })(this);
  return out;
};

function collectDescendants(root) {
  var out = [];
  (function walk(node) {
    for (var i = 0; i < node.childNodes.length; i++) {
      out.push(node.childNodes[i]);
      walk(node.childNodes[i]);
    }
  })(root);
  return out;
}

function rowText(tr) {
  return collectDescendants(tr)
    .map(function (n) { return n.textContent; })
    .concat([tr.textContent])
    .join(' ');
}

// Every element id report-doctor.js queries.
var IDS = [
  'report-file', 'report-json', 'analyze-report', 'clear-report',
  'doctor-error', 'doctor-output', 'doctor-title', 'doctor-status',
  'doctor-metrics', 'doctor-findings', 'doctor-actions', 'doctor-support',
  'copy-support', 'email-support', 'bootstrap-file', 'bootstrap-json',
  'doctor-tags-section', 'doctor-tags-table', 'doctor-tags-summary'
];

var elements = {};
IDS.forEach(function (id) { elements[id] = new StubElement('div'); });
// Both result areas start hidden, as in report-doctor.html.
elements['doctor-output'].classList.add('hidden');
elements['doctor-tags-section'].classList.add('hidden');

var documentStub = {
  getElementById: function (id) { return elements[id] || null; },
  createElement: function (tag) { return new StubElement(tag); }
};

// ---------------------------------------------------------------------------
// Load report-doctor.js
// ---------------------------------------------------------------------------

var source = fs.readFileSync(path.join(__dirname, '..', 'report-doctor.js'), 'utf8');
var sandbox = {
  document: documentStub,
  navigator: {},
  console: console,
  setTimeout: setTimeout
};

try {
  vm.runInNewContext(source, sandbox, { filename: 'report-doctor.js' });
} catch (err) {
  console.error('FAIL: report-doctor.js threw at load time — every listener');
  console.error('registered after the throw is silently dead in production.');
  throw err;
}

// ---------------------------------------------------------------------------
// Drive the parts list with a hostile sidecar
// ---------------------------------------------------------------------------

var HOSTILE = '<img src=x onerror=alert(1)>';
var VALID_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
var sidecar = {
  schema: 'bcs.parts_bootstrap/1.0',
  rows: [
    // 0: hostile markup in every displayed field, including part_id
    { piece_mark: HOSTILE, profile_hint: HOSTILE, quantity: HOSTILE, part_id: HOSTILE },
    // 1: valid opaque part_id, hostile piece mark
    { piece_mark: HOSTILE, profile_hint: 'W12x26', quantity: 2, part_id: VALID_ID },
    // 2: no part_id at all
    { piece_mark: 'C3', profile_hint: 'L3x3x1/4', quantity: 1 },
    // 3: attribute-injection attempt in part_id and quote-laden text fields
    { piece_mark: 'D"4', profile_hint: 'attr" onmouseover="alert(1)', quantity: 4, part_id: 'abc" onmouseover="alert(1)' }
  ]
};

var bootstrapInput = elements['bootstrap-json'];
var tagsTable = elements['doctor-tags-table'];

assert.ok(
  (bootstrapInput.listeners.blur || []).length > 0,
  'bootstrap-json blur listener was never attached (load-time regression?)'
);

bootstrapInput.value = JSON.stringify(sidecar);
bootstrapInput.dispatch('blur');

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

// A. The rendering path must never assign innerHTML at all.
assert.strictEqual(
  innerHTMLWrites.length, 0,
  'innerHTML was assigned during Tags rendering: ' + JSON.stringify(innerHTMLWrites)
);

// B. Only the expected table elements exist — the hostile payload must not
//    materialize as an element of any kind.
var ALLOWED_TAGS = ['TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'BUTTON'];
var everything = collectDescendants(tagsTable);
everything.forEach(function (node) {
  assert.ok(
    ALLOWED_TAGS.indexOf(node.tagName) >= 0,
    'unexpected element created during rendering: <' + node.tagName + '>'
  );
});

// C. No event-handler attribute and no attribute other than data-url.
everything.forEach(function (node) {
  Object.keys(node.attributes).forEach(function (name) {
    assert.ok(!/^on/i.test(name), 'event-handler attribute injected: ' + name);
    assert.ok(name === 'data-url' || name === 'aria-label', 'unexpected attribute: ' + name);
  });
});

var table = tagsTable.childNodes[0];
assert.ok(table && table.tagName === 'TABLE', 'tags table was not rendered');
var tbody = table.childNodes[1];
assert.ok(tbody && tbody.tagName === 'TBODY', 'tbody missing');
var trs = tbody.childNodes;
assert.strictEqual(trs.length, 4, 'expected 4 rendered rows, got ' + trs.length);

var UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// Row 0: every field hostile — literal text, no tag link.
var r0 = trs[0].childNodes;
assert.strictEqual(r0[0].textContent, HOSTILE, 'piece mark must render the payload literally');
assert.strictEqual(r0[1].textContent, HOSTILE, 'profile must render the payload literally');
assert.strictEqual(r0[2].textContent, HOSTILE, 'quantity must render the payload literally');
assert.ok(rowText(trs[0]).indexOf('bluecollar-systems.com') < 0, 'hostile part_id must not produce a tag URL');
assert.strictEqual(trs[0].querySelectorAll('.copy-tag').length, 0, 'hostile part_id row must have no copy button');

// Row 1: valid opaque part_id — exactly the fixed-origin encoded URL.
var expectedUrl = 'https://bluecollar-systems.com/p/' + encodeURIComponent(VALID_ID);
var r1 = trs[1].childNodes;
assert.strictEqual(r1[0].textContent, HOSTILE, 'hostile mark next to a valid id still renders literally');
assert.strictEqual(r1[3].textContent, expectedUrl, 'valid part_id must yield the fixed-origin encoded tag URL');
var copyButtons = trs[1].querySelectorAll('.copy-tag');
assert.strictEqual(copyButtons.length, 1, 'valid part_id row must have one copy button');
assert.strictEqual(copyButtons[0].getAttribute('data-url'), expectedUrl, 'copy button data-url must match the tag URL');

// Row 2: no part_id — no tag link, and no random UUID minted.
assert.ok(rowText(trs[2]).indexOf('bluecollar-systems.com') < 0, 'row without part_id must not get a tag URL');
assert.ok(!UUID_RE.test(rowText(trs[2])), 'row without part_id must not receive a random UUID');
assert.strictEqual(trs[2].childNodes[3].textContent, '— (no part_id in sidecar)');

// Row 3: attribute-injection part_id rejected; quoted text renders literally.
var r3 = trs[3].childNodes;
assert.strictEqual(r3[0].textContent, 'D"4');
assert.strictEqual(r3[1].textContent, 'attr" onmouseover="alert(1)');
assert.ok(rowText(trs[3]).indexOf('bluecollar-systems.com') < 0, 'malformed part_id must not produce a tag URL');
assert.strictEqual(trs[3].querySelectorAll('.copy-tag').length, 0, 'malformed part_id row must have no copy button');

// The summary line is literal text too, and counts the one valid tag link.
assert.strictEqual(
  elements['doctor-tags-summary'].textContent,
  '4 parts listed. 1 of 4 has a tag link; the others carry no valid part_id.'
);
assert.strictEqual(elements['doctor-tags-section'].classList.contains('hidden'), false,
  'a parts file alone must show the parts list (no report loaded)');
assert.strictEqual(elements['doctor-output'].classList.contains('hidden'), true,
  'a parts file alone must not show a report diagnosis');

// D. Re-render replaces (not appends) the table.
bootstrapInput.dispatch('blur');
assert.strictEqual(tagsTable.childNodes.length, 1, 're-render must replace the previous table');
assert.strictEqual(innerHTMLWrites.length, 0, 're-render must not assign innerHTML');

console.log('PASS report_doctor_xss_test: hostile sidecar rendered as literal text;');
console.log('  no injected elements/attributes, no innerHTML, no random UUIDs,');
console.log('  valid part_id -> ' + expectedUrl);

// Import result fixtures use the shared bcs.import_report/1.1 fields written
// by pdfcadcore/import_report.py across the Python hosts and SketchUp QAReport.
// The terminal fixtures mirror FreeCAD's _write_terminal_representation_failure_report
// and Blender's write_import_report delivery map; all values are fictional.
function sharedReport() {
  return {
    schema: 'bcs.import_report/1.1',
    host: { app: 'freecad' },
    importer: { version: '1.2.3' },
    input: { pages: 1 },
    mode: 'vector',
    result: { primitives: 7, text_entities: 2, layers: 1 },
    fallback: { used: false },
    extra: { text_mode: 'labels' }
  };
}

function analyzeInput(value) {
  elements['report-json'].value = typeof value === 'string' ? value : JSON.stringify(value);
  elements['analyze-report'].dispatch('click');
}

var validReportCases = 0;
var invalidReportCases = 0;

function expectReport(value, expectedStatus, expectedHeading) {
  analyzeInput(value);
  assert.strictEqual(elements['doctor-error'].textContent, '', 'valid report was rejected');
  assert.strictEqual(elements['doctor-output'].classList.contains('hidden'), false);
  assert.strictEqual(elements['doctor-status'].textContent, expectedStatus);
  if (expectedHeading) assert.strictEqual(elements['doctor-title'].textContent, expectedHeading);
  validReportCases++;
}

function metricValue(label) {
  var card = elements['doctor-metrics'].childNodes.find(function(node) {
    return node.childNodes[0].textContent === label;
  });
  return card && card.childNodes[1].textContent;
}

// First exercise the original false-positive defect so this suite fails on
// the old script for its misleading health claim, not an unrelated alias.
var failed = sharedReport();
failed.extra.result_status = 'failed';
failed.extra.terminal_failure = { type: 'TextRepresentationFailure', message: HOSTILE };
failed.fallback = { used: true, reason: 'fixture fallback' };
failed.extra.auto_resolved_mode = 'raster';
failed.result.primitives = 100001; // later performance warning cannot demote failure
expectReport(failed, 'Failed', 'Import Failed');
assert.strictEqual(elements['doctor-status'].className, 'doctor-pill doctor-pill-risk');
assert.ok(elements['doctor-support'].textContent.includes('Import result: Failed'));
assert.ok(elements['doctor-support'].textContent.includes('Failure details: ' + HOSTILE));
assert.ok(rowText(elements['doctor-findings']).includes('Failure details: ' + HOSTILE));
assert.strictEqual(innerHTMLWrites.length, 0, 'failure details must remain literal text');
assert.ok(!collectDescendants(elements['doctor-findings']).some(function(node) { return node.tagName === 'IMG'; }));

var healthy = sharedReport();
healthy.extra.result_status = 'success';
expectReport(healthy, 'Healthy', 'Import Looks Healthy');
assert.strictEqual(metricValue('Host'), 'FreeCAD');
assert.strictEqual(metricValue('Version'), '1.2.3');
assert.strictEqual(metricValue('Pages'), '1');
assert.strictEqual(metricValue('Text items'), '2');
healthy.schema = 'bcs.import_report/1.0';
expectReport(healthy, 'Healthy');
delete healthy.schema;
expectReport(healthy, 'Healthy');
expectReport({ app: { name: 'Blender' }, result: { pages: 1, geometry: 12 } }, 'Healthy');
expectReport({ application: { name: 'SketchUp' }, summary: { page_count: 1, entities: 9 } }, 'Healthy');
expectReport({ host: 'LibreCAD', pages: 1, text_mode: 'labels' }, 'Healthy');

[
  ['failed', 'Failed'], ['error', 'Failed'], ['cancelled', 'Cancelled'], ['canceled', 'Cancelled'],
  ['incomplete', 'Incomplete'], ['pending', 'Incomplete'], ['pending_export', 'Incomplete']
].forEach(function(example) {
  ['extra', 'result'].forEach(function(location) {
    var report = sharedReport();
    report[location][location === 'extra' ? 'result_status' : 'status'] = example[0];
    expectReport(report, example[1], 'Import ' + example[1]);
    assert.strictEqual(elements['doctor-status'].className, 'doctor-pill doctor-pill-risk');
  });
});

var incomplete = sharedReport();
incomplete.host.app = 'blender';
incomplete.extra.result_status = 'incomplete';
incomplete.extra.terminal_failure = { text_delivery: { required_source_items: 2, delivered_items: 1 } };
expectReport(incomplete, 'Incomplete');
assert.ok(elements['doctor-support'].textContent.includes('"delivered_items":1'));

var terminalOnly = sharedReport();
terminalOnly.extra.terminal_failure = { message: 'Requested representation was not delivered.' };
expectReport(terminalOnly, 'Failed');
terminalOnly.extra.result_status = 'success';
expectReport(terminalOnly, 'Failed');
assert.ok(elements['doctor-support'].textContent.includes('Import result: Failed'));
delete terminalOnly.extra.terminal_failure;
terminalOnly.result.status = 'failed';
expectReport(terminalOnly, 'Failed');
delete terminalOnly.result.status;
terminalOnly.extra.open_failure = { message: 'Fixture PDF could not be opened.' };
expectReport(terminalOnly, 'Failed');
delete terminalOnly.extra.open_failure;
terminalOnly.extra.result_status = 'future_unrecognized_status';
expectReport(terminalOnly, 'Review', 'Import Status Needs Review');

[
  'broken json', '%PDF-1.7\n1 0 obj\n<<>>\nendobj', '{}', 'null', '[]', '42', '"hello"',
  '{"unrelated":"document"}', '{"host":"Blender"}',
  '{"schema":{"toString":null,"valueOf":null}}',
  '{"host":{"toString":null,"valueOf":null},"result":{"pages":1}}',
  '{"host":"Blender","result":{"pages":-1}}',
  '{"schema":"bcs.import_report/1.1"}',
  '{"schema":"bcs.parts_bootstrap/1.0","rows":[]}',
  '{"schema":"other/1.0","host":"Blender","result":{"pages":1}}',
  '{"schema":"bcs.ready_check/1.0","status":"pass","checks":[]}',
  '{"schema":"bcs.resumable_import_report/1.0"}',
  '{"schema":"bcs.resumable_import_report/1.0","result":"complete","pages_requested":[],"pages_certified":[]}',
  '{"schema":"bcs.resumable_import_report/1.0","result":"complete","pages_requested":[0],"pages_certified":[0]}',
  '{"schema":"bcs.resumable_import_report/1.0","result":"complete","pages_requested":[1],"pages_certified":"1"}',
  '{"schema":"bcs.resumable_import_report/1.0","result":"complete","pages_requested":[1],"pages_certified":[1],"pages_degraded":["bad"]}',
  '{"schema":"bcs.resumable_import_report/1.0","result":"complete","pages_requested":[1],"pages_certified":[1],"page_reports":[42]}',
  '{"schema":"bcs.resumable_import_report/1.0","result":"complete","pages_requested":[1],"pages_certified":[1],"warnings":-1}',
  '{"schema":"bcs.resumable_import_report/2.0","result":"complete","pages_requested":[1],"pages_certified":[1]}'
].forEach(function(invalid) {
  // Always precede failure with a real result and tag table to expose stale UI.
  expectReport(sharedReport(), 'Healthy');
  assert.ok(elements['doctor-tags-table'].childNodes.length);
  analyzeInput(invalid);
  assert.ok(elements['doctor-error'].textContent, 'invalid input must explain why it was rejected');
  assert.ok(!/Unexpected token/i.test(elements['doctor-error'].textContent), 'error must never expose raw JSON.parse Unexpected token');
  assert.strictEqual(elements['doctor-output'].classList.contains('hidden'), true);
  assert.strictEqual(elements['doctor-tags-section'].classList.contains('hidden'), true);
  assert.strictEqual(elements['doctor-title'].textContent, '');
  assert.strictEqual(elements['doctor-status'].textContent, 'Waiting');
  assert.strictEqual(elements['doctor-support'].textContent, '');
  assert.strictEqual(elements['email-support'].href, 'mailto:support@bluecollar-systems.com');
  ['doctor-metrics', 'doctor-findings', 'doctor-actions', 'doctor-tags-table'].forEach(function(id) {
    assert.strictEqual(elements[id].childNodes.length, 0, id + ' must not retain stale output');
  });
  invalidReportCases++;
});

// An empty report box with a parts file is a parts-only request (T18): the
// parts list is rendered again from the parts box, and no stale report
// output survives.
expectReport(sharedReport(), 'Healthy');
analyzeInput('');
assert.strictEqual(elements['doctor-error'].textContent, '', 'a parts file alone is not an error');
assert.strictEqual(elements['doctor-output'].classList.contains('hidden'), true);
assert.strictEqual(elements['doctor-title'].textContent, '');
assert.strictEqual(elements['doctor-status'].textContent, 'Waiting');
assert.strictEqual(elements['doctor-support'].textContent, '');
assert.strictEqual(elements['email-support'].href, 'mailto:support@bluecollar-systems.com');
['doctor-metrics', 'doctor-findings', 'doctor-actions'].forEach(function(id) {
  assert.strictEqual(elements[id].childNodes.length, 0, id + ' must not retain stale output');
});
assert.strictEqual(elements['doctor-tags-section'].classList.contains('hidden'), false);
assert.strictEqual(elements['doctor-tags-table'].childNodes.length, 1, 'parts list must be rendered once');
assert.strictEqual(elements['doctor-tags-table'].childNodes[0].childNodes[1].childNodes.length, 4);
assert.strictEqual(innerHTMLWrites.length, 0);
invalidReportCases++;

// With no parts file either, an empty report box is rejected as before.
elements['bootstrap-json'].value = '';
expectReport(sharedReport(), 'Healthy');
analyzeInput('');
assert.ok(elements['doctor-error'].textContent, 'an empty request must explain what to load');
assert.strictEqual(elements['doctor-output'].classList.contains('hidden'), true);
assert.strictEqual(elements['doctor-tags-section'].classList.contains('hidden'), true);
assert.strictEqual(elements['doctor-tags-table'].childNodes.length, 0);
assert.strictEqual(elements['doctor-tags-summary'].textContent, '');
invalidReportCases++;
elements['bootstrap-json'].value = JSON.stringify(sidecar);

expectReport({
  schema: 'bcs.ready_check/1.0', product: 'Fixture', status: 'pass',
  checks: [{ id: 'fixture', status: 'pass', message: 'Fixture passed.' }]
}, 'Ready', 'Ready Check — Fixture');
assert.strictEqual(elements['doctor-tags-section'].classList.contains('hidden'), true);
[['fail', 'Not Ready'], ['warn', 'Review']].forEach(function(example) {
  expectReport({
    schema: 'bcs.ready_check/1.0', product: 'Fixture', status: 'pass',
    checks: [{ id: 'fixture', status: example[0], message: 'Fixture needs attention.' }]
  }, example[1], 'Ready Check — Fixture');
  assert.strictEqual(metricValue('Status'), example[0]);
  assert.ok(elements['doctor-support'].textContent.includes('Status: ' + example[0]));
  assert.ok(elements['doctor-support'].textContent.includes('Reported status: pass'));
  assert.ok(!rowText(elements['doctor-actions']).includes('No repair actions needed'));
});
expectReport({
  schema: 'bcs.ready_check/1.0', product: 'Fixture', status: 'fail',
  checks: [{ id: 'fixture', status: 'pass', message: 'Fixture passed.' }]
}, 'Not Ready');
assert.ok(!rowText(elements['doctor-findings']).includes('All ready checks passed'));
assert.ok(!rowText(elements['doctor-actions']).includes('No repair actions needed'));

// Resumable import reports (bcs.resumable_import_report/1.0) written by LibreCAD GUI / --resume.
var resumableClean = {
  schema: 'bcs.resumable_import_report/1.0',
  result: 'complete',
  input_sha256: '0'.repeat(64),
  options_sha256: '1'.repeat(64),
  pages_requested: [1, 2],
  pages_certified: [1, 2],
  pages_degraded: [],
  text_items_degraded: [],
  text_items_degraded_total: 0,
  text_items_degraded_truncated: false,
  page_reports: [
    'C:\\fictional_jobs\\D042_resume\\page_0001_import_report.json',
    'C:\\fictional_jobs\\D042_resume\\page_0002_import_report.json'
  ],
  warnings: 0,
  clip_fill_delivery: { resolved_exactly: 4, dropped_invisible: 0, approximated: 0, dropped: 0 },
  text_glyph_codes: { spans_examined: 0, recovered: 0, unproven: 0 },
  searchable_text_companions: { enabled: true, written: 18, not_representable: 0, failed: 0, mismatch: 0, layers: ['P001_TEXT_SEARCH', 'P002_TEXT_SEARCH'] },
  resolved_scale: { factor: 48, notation: '1/4" = 1\'-0"', source: 'titleblock', confidence: 0.98, fallback_reason: null },
  pictures_omitted_r12: { pictures: 0, pages: [] },
  output: 'C:\\fictional_jobs\\D042.dxf'
};
expectReport(resumableClean, 'Healthy', 'Resumable Import Looks Healthy');
assert.strictEqual(metricValue('Host'), 'LibreCAD');
assert.strictEqual(metricValue('Result'), 'Complete');
assert.strictEqual(metricValue('Pages requested'), '2');
assert.strictEqual(metricValue('Pages certified'), '2');
assert.strictEqual(metricValue('Pages degraded'), '0');
assert.strictEqual(metricValue('Pages skipped'), '0');
assert.strictEqual(metricValue('Warnings'), '0');
assert.strictEqual(metricValue('Page reports'), '2');
assert.ok(metricValue('Resolved scale').includes('1/4" = 1\'-0"'));
assert.ok(rowText(elements['doctor-findings']).includes('Drawing scale found: 1/4" = 1\'-0" (98% confidence, factor 48'));
assert.ok(rowText(elements['doctor-findings']).includes('Searchable text companions enabled: 18 hidden string(s) written'));
assert.ok(rowText(elements['doctor-actions']).includes('page_reports'));
assert.ok(rowText(elements['doctor-actions']).includes('_resume'));
assert.ok(!elements['doctor-support'].textContent.includes('C:\\fictional_jobs\\'), 'support summary must not leak local filesystem paths');
assert.strictEqual(elements['doctor-tags-section'].classList.contains('hidden'), false, 'parts sidecar still renders alongside resumable report');

// Minimal early v1.0 resumable report (without optional newer keys) still validates cleanly.
expectReport({
  schema: 'bcs.resumable_import_report/1.0',
  result: 'complete',
  pages_requested: [1],
  pages_certified: [1]
}, 'Healthy', 'Resumable Import Looks Healthy');
assert.strictEqual(metricValue('Host'), 'LibreCAD');
assert.strictEqual(metricValue('Resolved scale'), 'None detected');

// Degraded / warning resumable report with hostile XSS payload inside degraded reason.
var resumableDegraded = {
  schema: 'bcs.resumable_import_report/1.0',
  result: 'complete',
  pages_requested: [1, 2, 3],
  pages_certified: [1],
  pages_degraded: [2],
  text_items_degraded: [
    { source_id: 'text_span:2:1', page: 2, text: 'DIM', reason: HOSTILE, reason_code: 'item_degraded_after_unproven_failure', proof_class: 'unproven_failure', delivered: 'raster' }
  ],
  text_items_degraded_total: 1,
  text_items_degraded_truncated: false,
  page_reports: [
    'C:\\fictional_jobs\\D042_resume\\page_0001_import_report.json',
    'C:\\fictional_jobs\\D042_resume\\page_0002_import_report.json'
  ],
  warnings: 7,
  clip_fill_delivery: { resolved_exactly: 1, dropped_invisible: 0, approximated: 1, dropped: 1 },
  text_glyph_codes: { spans_examined: 2, recovered: 1, unproven: 1 },
  searchable_text_companions: { enabled: true, written: 10, not_representable: 1, failed: 1, mismatch: 0, layers: ['P001_TEXT_SEARCH'] },
  resolved_scale: { factor: 48, notation: '1/4" = 1\'-0"', source: 'note', confidence: 0.55, fallback_reason: 'low_confidence' },
  pictures_omitted_r12: { pictures: 2, pages: [{ page: 2, pictures: 2, layer: 'P002_PICTURES_OMITTED_R12' }] }
};
expectReport(resumableDegraded, 'Review');
assert.strictEqual(metricValue('Host'), 'LibreCAD');
assert.strictEqual(metricValue('Pages requested'), '3');
assert.strictEqual(metricValue('Pages certified'), '1');
assert.strictEqual(metricValue('Pages degraded'), '1');
assert.strictEqual(metricValue('Pages skipped'), '1');
assert.strictEqual(metricValue('Warnings'), '7');
assert.strictEqual(metricValue('Resolved scale'), 'Unverified (1/4" = 1\'-0")');
var degradedFindings = rowText(elements['doctor-findings']);
var degradedActions = rowText(elements['doctor-actions']);
assert.ok(degradedFindings.includes('Drawing scale was not confirmed (1/4" = 1\'-0") at 55% confidence'));
assert.ok(degradedFindings.includes('Degraded text: 1 text item(s) could not be certified on page(s) 2'));
assert.ok(degradedFindings.includes(HOSTILE), 'degraded reason renders literally');
assert.ok(degradedFindings.includes('DXF R12 picture omission: 2 picture(s) were left out'));
assert.ok(degradedFindings.includes('Searchable text companions: 10 written, 1 failed, 0 verification mismatch(es)'));
assert.ok(degradedFindings.includes('Clipped fills: 1 dropped and 1 approximated'));
assert.ok(degradedFindings.includes('Raw glyph-code text: 1 span(s) had unproven glyph-code mappings'));
assert.ok(degradedFindings.includes('Skipped or unfinished page(s): 3'));
assert.ok(degradedActions.includes('P###_TEXT_DEGRADED'));
assert.ok(degradedActions.includes('DXF R2010'));
assert.ok(degradedActions.includes('Convert / Resume'));
assert.ok(degradedActions.includes('page_reports') && degradedActions.includes('_resume'));
assert.strictEqual(innerHTMLWrites.length, 0, 'resumable report rendering must never use innerHTML');
assert.ok(!collectDescendants(elements['doctor-findings']).some(function(node) { return node.tagName === 'IMG'; }));

// Cancelled resumable report retains terminal Cancelled risk status.
expectReport({
  schema: 'bcs.resumable_import_report/1.0',
  result: 'cancelled',
  pages_requested: [1, 2, 3],
  pages_certified: [1],
  pages_degraded: [],
  warnings: 0,
  page_reports: ['C:\\fictional_jobs\\D042_resume\\page_0001_import_report.json']
}, 'Cancelled', 'Resumable Import Cancelled');
assert.strictEqual(elements['doctor-status'].className, 'doctor-pill doctor-pill-risk');
assert.strictEqual(metricValue('Pages skipped'), '2');
assert.ok(rowText(elements['doctor-actions']).includes('Convert / Resume'));
assert.ok(rowText(elements['doctor-actions']).includes('_resume'));

elements['clear-report'].dispatch('click');
assert.strictEqual(elements['report-json'].value, '');
assert.strictEqual(elements['doctor-support'].textContent, '');
assert.strictEqual(elements['doctor-output'].classList.contains('hidden'), true);
console.log('PASS report_doctor_result_contract: ' + validReportCases + ' valid report renders, ' + invalidReportCases +
  ' invalid input rejections; failure precedence, legacy/shared reports and stale-result clearing');
